import { Cell, PayRunInput, PayrollFile, PayrollProvider, PayrollReport, Sheet, WithdrawalKind, cellCents, cellText } from "@elements/payroll";

/* The vendor's name as payroll stores it. */
const VENDOR = "adp";

/* The report this provider reads, as ADP names it in the file's second line. */
const REPORT = "Payroll Summary";

/* The money columns of the Payroll Summary, by the heading ADP gives each. */
const TOTAL_PAID = "Total Paid";
const TAX_WITHHELD = "Tax Withheld";
const DEDUCTIONS = "Deductions";
const NET_PAY = "Net Pay";
const EMPLOYER_LIABILITY = "Employer Liability";
const TOTAL_EXPENSES = "Total Expenses";
const CHECK_DATE = "Check Date";
const NAME = "Name";

const REQUIRED = [CHECK_DATE, TOTAL_PAID, TAX_WITHHELD, DEDUCTIONS, NET_PAY, EMPLOYER_LIABILITY, TOTAL_EXPENSES];

/* ADP writes a check date as month/day/year, and after " - " a label for some rows. */
const CHECK_DATE_CELL = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*(?:-\s*(.*))?$/;

/*
 * The label ADP puts after the check date of the rows that are not a payroll
 * it ran: the totals of an earlier provider, loaded when the company moved
 * to ADP. ADP took nothing from the bank for them.
 */
const PRIOR = /^prior\b/i;

/* The value after "Report:" in the lines above the table, or undefined when the sheet has no such line. */
function reportName(sheet: Sheet): string | undefined {
  for (const row of sheet.rows.slice(0, 10)) {
    const match = /^Report:\s*(.*)$/.exec(cellText(row[0]).trim());

    if (match) {
      return match[1].trim();
    }
  }

  return undefined;
}

/* Whether the lines above the table are the ones ADP RUN writes: "Company: ..." then "Report: ...". */
function isAdpReport(sheet: Sheet): boolean {
  const first = sheet.rows.slice(0, 10).map((row) => cellText(row[0]).trim());

  return first.some((line) => line.startsWith("Company:")) && reportName(sheet) !== undefined;
}

/* The row of column headings, and the column of each heading. */
interface Header {
  row: number;
  columns: Map<string, number>;
}

/* Finds the heading row in the first rows of the sheet: the one that has a Check Date heading. */
function findHeader(sheet: Sheet): Header | undefined {
  for (let row = 0; row < Math.min(sheet.rows.length, 30); row++) {
    const columns = new Map<string, number>();

    sheet.rows[row].forEach((cell: Cell, column: number) => {
      const heading = cellText(cell).trim();

      if (heading !== "") {
        columns.set(heading, column);
      }
    });

    if (columns.has(CHECK_DATE) && columns.has(TOTAL_PAID)) {
      return { row, columns };
    }
  }

  return undefined;
}

/* A check date cell as a calendar day and the label after it. */
interface CheckDate {
  day: string;
  label: string;
}

function readCheckDate(cell: Cell | undefined): CheckDate | undefined {
  if (!cell) {
    return undefined;
  }

  if (cell.type === "date") {
    return { day: cell.value, label: "" };
  }

  const match = CHECK_DATE_CELL.exec(cellText(cell).trim());

  if (!match) {
    return undefined;
  }

  return {
    day: `${match[3]}-${match[1].padStart(2, "0")}-${match[2].padStart(2, "0")}`,
    label: (match[4] ?? "").trim(),
  };
}

/* The sums of one check date's rows. */
interface Sums {
  day: string;
  label: string;
  names: Set<string>;
  grossCents: number;
  taxWithheldCents: number;
  deductionsCents: number;
  netPayCents: number;
  employerLiabilityCents: number;
  totalExpensesCents: number;
}

function toPayRun(sums: Sums): PayRunInput {
  const notes = [
    "The Payroll Summary has one Employer Liability column. It holds employer taxes and employer benefit contributions together, and both are in employerTaxesCents.",
  ];

  /* ADP takes net pay as one debit. Taxes, and deductions with the employer's share, follow as their own debits. */
  const restCents = sums.totalExpensesCents - sums.netPayCents;
  const rest = sums.deductionsCents === 0 ? WithdrawalKind.Taxes : WithdrawalKind.TaxesAndDeductions;

  if (sums.deductionsCents !== 0) {
    notes.push("The file does not say how the rest is split between the tax debit and the deductions debit.");
  }

  return {
    vendor: VENDOR,

    /* ADP gives a run no id. The label after a check date, when a row has one, tells apart two runs of one day. */
    vendorId: sums.label === "" ? undefined : sums.label,
    paidOn: sums.day,
    grossCents: sums.grossCents,
    employeeTaxesCents: sums.taxWithheldCents,
    employerTaxesCents: sums.employerLiabilityCents,
    benefitsEmployerCents: 0,
    deductionsCents: sums.deductionsCents,
    netPayCents: sums.netPayCents,

    /* Total Expenses is Total Paid plus Employer Liability: everything ADP takes from the bank for the run. */
    totalCents: sums.totalExpensesCents,
    details: {
      employees: sums.names.size,
      earnings: { [TOTAL_PAID]: sums.grossCents },
      employeeTaxes: { [TAX_WITHHELD]: sums.taxWithheldCents },
      employerTaxes: { [EMPLOYER_LIABILITY]: sums.employerLiabilityCents },
      deductions: { [DEDUCTIONS]: sums.deductionsCents },
      employerBenefits: {},
      withdrawals: [
        { kind: WithdrawalKind.NetPay, amountCents: sums.netPayCents },
        { kind: rest, amountCents: restCents },
      ],
      notes,
    },
  };
}

/* The pay runs of a Payroll Summary sheet: one for each check date, without the prior provider's rows. */
function readSummary(sheet: Sheet): PayRunInput[] {
  const header = findHeader(sheet);

  if (!header) {
    throw new Error("The ADP Payroll Summary has no row of column headings with Check Date and Total Paid.");
  }

  for (const heading of REQUIRED) {
    if (!header.columns.has(heading)) {
      throw new Error(`The ADP Payroll Summary has no ${heading} column.`);
    }
  }

  const column = (heading: string): number => header.columns.get(heading) ?? -1;
  const runs = new Map<string, Sums>();
  let listedCents = 0;
  let companyTotalCents: number | undefined;

  for (let index = header.row + 1; index < sheet.rows.length; index++) {
    const row = sheet.rows[index];
    const checkDate = readCheckDate(row[column(CHECK_DATE)]);

    if (!checkDate) {
      /* The row under "Company Totals and Count" holds the sums of every row above. */
      if (cellText(sheet.rows[index - 1]?.[0]).startsWith("Company Totals") && companyTotalCents === undefined) {
        companyTotalCents = cellCents(row[column(TOTAL_EXPENSES)]);
      }

      continue;
    }

    listedCents += cellCents(row[column(TOTAL_EXPENSES)]);

    if (PRIOR.test(checkDate.label)) {
      continue;
    }

    const key = `${checkDate.day} ${checkDate.label}`;
    let sums = runs.get(key);

    if (!sums) {
      sums = {
        day: checkDate.day,
        label: checkDate.label,
        names: new Set<string>(),
        grossCents: 0,
        taxWithheldCents: 0,
        deductionsCents: 0,
        netPayCents: 0,
        employerLiabilityCents: 0,
        totalExpensesCents: 0,
      };

      runs.set(key, sums);
    }

    sums.names.add(cellText(row[column(NAME)]).trim());
    sums.grossCents += cellCents(row[column(TOTAL_PAID)]);
    sums.taxWithheldCents += cellCents(row[column(TAX_WITHHELD)]);
    sums.deductionsCents += cellCents(row[column(DEDUCTIONS)]);
    sums.netPayCents += cellCents(row[column(NET_PAY)]);
    sums.employerLiabilityCents += cellCents(row[column(EMPLOYER_LIABILITY)]);
    sums.totalExpensesCents += cellCents(row[column(TOTAL_EXPENSES)]);
  }

  if (companyTotalCents !== undefined && companyTotalCents !== listedCents) {
    throw new Error("The rows of the ADP Payroll Summary do not add up to its Company Totals row, so the file was not read.");
  }

  return [...runs.values()]
    .toSorted((a, b) => a.day.localeCompare(b.day) || a.label.localeCompare(b.label))
    .map(toPayRun);
}

/**
 * Reads the ADP RUN Payroll Summary report, downloaded as Excel. Each check
 * date in the file is one pay run. Pass it to payroll:
 *
 *   payroll.configure(config.payroll, { providers: [adp.provider] });
 */
export const provider: PayrollProvider = {
  vendor: VENDOR,

  recognizes(file: PayrollFile): boolean {
    return file.workbook !== undefined && file.workbook.sheets.some(isAdpReport);
  },

  read(file: PayrollFile): PayrollReport {
    const sheet = file.workbook?.sheets.find(isAdpReport);

    if (!sheet) {
      throw new Error("The file is not an ADP report.");
    }

    const report = reportName(sheet);

    if (report !== REPORT) {
      throw new Error(`The file is ADP's ${report} report. Download the Payroll Summary report as Excel and drop that file.`);
    }

    return { report: REPORT, payRuns: readSummary(sheet) };
  },
};
