import { ValidationError, test, equal } from "@elements/app";
import { Cell, PayrollFile, WithdrawalKind, readWorkbook, writeWorkbook } from "@elements/payroll";
import { provider } from "./provider";

function text(value: string): Cell {
  return { type: "string", value };
}

function dollars(value: number): Cell {
  return { type: "number", value };
}

const HEADINGS = [
  "Pay Frequency",
  "Department",
  "Check Date",
  "Name",
  "Hours",
  "Total Paid",
  "Tax Withheld",
  "Deductions",
  "Net Pay",
  "Payment Details/Check No",
  "Employer Liability",
  "Total Expenses",
].map(text);

/* One person's row for a check date, in the Payroll Summary's column order. Invented people and amounts. */
function line(checkDate: string, name: string, paid: number, tax: number, deductions: number, liability: number): Cell[] {
  return [
    text("Biweekly"),
    text(""),
    text(checkDate),
    text(name),
    dollars(0),
    dollars(paid),
    dollars(tax),
    dollars(deductions),
    dollars(paid - tax - deductions),
    text("DD"),
    dollars(liability),
    dollars(paid + liability),
  ];
}

function totals(label: string, lines: Cell[][]): Cell[][] {
  const sum = (column: number): Cell => {
    return dollars(lines.reduce((total, each) => total + (each[column] as { value: number }).value, 0));
  };

  return [
    [text(label)],
    [text(""), text(""), text(""), text(""), sum(4), sum(5), sum(6), sum(7), sum(8), text(""), sum(10), sum(11)],
  ];
}

/* A file in the layout ADP RUN downloads: four lines, two blank rows, the headings in row 7, then the rows and totals. */
function summaryFile(report: string, lines: Cell[][]): PayrollFile {
  const bytes = writeWorkbook([
    {
      name: report,
      rows: [
        [text("Company: Example Bakery Inc")],
        [text(`Report: ${report}`)],
        [text("Check Dates From: 5/2/2031 - Prior 1")],
        [text("To: 6/13/2031 - Payroll 1")],
        [],
        [],
        HEADINGS,
        ...lines,
        [],
        [],
        [],
        ...totals(`Company Totals and Count :  ${lines.length}`, lines),
        ...totals("Pay Frequency Totals and Count", lines),
      ],
    },
  ]);

  return { name: "summary.xlsx", bytes, workbook: readWorkbook(bytes) };
}

const LINES = [
  line("06/13/2031 ", "Example, Ada", 3000, 700.25, 150, 329.5),
  line("06/13/2031 ", "Sample, Grace", 2000.1, 400.1, 0, 153.01),
  line("05/30/2031 ", "Example, Ada", 3000, 700.24, 0, 229.5),
  line("05/02/2031  - Prior", "Example, Ada", 12000, 2800, 0, 918),
];

/*
 * The reason the provider refuses a file, or "" when it reads the file. The
 * provider refuses with a ValidationError: payroll shows that class's text to
 * the person who dropped the file, and the text of no other error.
 */
function refusal(file: PayrollFile): string {
  try {
    provider.read(file);
  }
  catch (error) {
    return error instanceof ValidationError ? error.message : `not a ValidationError: ${(error as Error).message}`;
  }

  return "";
}

test("payroll-adp", () => {
  test("recognizes an ADP report and nothing else", () => {
    const other = writeWorkbook([{ name: "Sheet1", rows: [[text("Check Date"), text("Total Paid")]] }]);

    equal(provider.recognizes(summaryFile("Payroll Summary", LINES)), true);
    equal(provider.recognizes({ name: "other.xlsx", bytes: other, workbook: readWorkbook(other) }), false);
    equal(provider.recognizes({ name: "runs.csv", bytes: new Uint8Array(), text: "Check Date,Total Paid" }), false);
  });

  test("each check date is one pay run, and the prior provider's rows are left out", () => {
    const read = provider.read(summaryFile("Payroll Summary", LINES));
    const payRuns = read.payRuns;

    equal(provider.vendor, "adp");
    equal(read.report, "Payroll Summary");
    equal(payRuns.map((payRun) => payRun.paidOn), ["2031-05-30", "2031-06-13"]);
    equal(payRuns.map((payRun) => payRun.vendor), ["adp", "adp"]);
    equal(payRuns.map((payRun) => payRun.vendorId), [undefined, undefined]);

    const june = payRuns[1];

    equal(june.grossCents, 500010);
    equal(june.employeeTaxesCents, 110035);
    equal(june.deductionsCents, 15000);
    equal(june.netPayCents, 374975);
    equal(june.employerTaxesCents, 48251);
    equal(june.benefitsEmployerCents, 0);
    equal(june.totalCents, 548261);
    equal(june.details.employees, 2);
    equal(june.details.earnings, { "Total Paid": 500010 });
    equal(june.details.employeeTaxes, { "Tax Withheld": 110035 });
    equal(june.details.deductions, { Deductions: 15000 });
    equal(june.details.employerTaxes, { "Employer Liability": 48251 });
    equal(june.details.withdrawals, [
      { kind: WithdrawalKind.NetPay, amountCents: 374975 },
      { kind: WithdrawalKind.TaxesAndDeductions, amountCents: 173286 },
    ]);

    equal(payRuns[0].totalCents, 322950);
    equal(payRuns[0].details.withdrawals[1], { kind: WithdrawalKind.Taxes, amountCents: 92974 });
  });

  test("another ADP report is refused with its name", () => {
    let message = "";

    try {
      provider.read(summaryFile("Payroll Details", LINES));
    }
    catch (error) {
      message = (error as Error).message;
    }

    equal(message, "The file is ADP's Payroll Details report. Download the Payroll Summary report as Excel and drop that file.");
  });

  test("rows that do not add up to the Company Totals row are refused", () => {
    const file = summaryFile("Payroll Summary", LINES);
    const sheet = file.workbook!.sheets[0];

    /* Take one person's row out after the totals were written. */
    sheet.rows.splice(8, 1);

    let message = "";

    try {
      provider.read(file);
    }
    catch (error) {
      message = (error as Error).message;
    }

    equal(message, "The rows of the ADP Payroll Summary do not add up to its Company Totals row, so the file was not read.");
  });

  test("an amount written as text that is not a number is refused, with the row and the text", () => {
    const file = summaryFile("Payroll Summary", LINES);

    /* Row 9 of the sheet is Grace's row of 06/13/2031. Column I is Net Pay. */
    file.workbook!.sheets[0].rows[8]![8] = text("see note");

    equal(
      refusal(file),
      'The ADP Payroll Summary has "see note" in the Net Pay column of row 9, and that text is not an amount.',
    );
  });

  test("an amount written with the cents after a comma is refused, never stored as another amount", () => {
    /* Row 9 of the sheet is Grace's row of 06/13/2031. Column I is Net Pay. */
    for (const written of ["1.234,56", "1 234,56", "1234,56", "1.234", "12,34.56"]) {
      const file = summaryFile("Payroll Summary", LINES);

      file.workbook!.sheets[0].rows[8]![8] = text(written);

      equal(
        refusal(file),
        `The ADP Payroll Summary has "${written}" in the Net Pay column of row 9, and that text is not an amount.`,
      );
    }

    /* The same amount written with a point before the cents is read, with or without the commas, and an empty cell is 0. */
    for (const [written, cents] of [["1,446.99", 144699], ["1446.99", 144699], ["$1,446.99", 144699], ["", 0]] as [string, number][]) {
      const file = summaryFile("Payroll Summary", LINES);

      file.workbook!.sheets[0].rows[8]![8] = text(written);

      equal([written, provider.read(file).payRuns[1].netPayCents], [written, 214975 + cents]);
    }
  });

  test("a summary that starts far down its sheet, after rows the file leaves out, is read", () => {
    const file = summaryFile("Payroll Summary", LINES);
    const rows = file.workbook!.sheets[0].rows;

    /* Rows 3 and 4 of the sheet, the two "Check Dates" lines, are left out of the file: no row is at their place. */
    delete rows[2];
    delete rows[3];

    equal([rows[2], rows[3]], [undefined, undefined]);
    equal(provider.recognizes(file), true);
    equal(provider.read(file).payRuns.map((payRun) => payRun.paidOn), ["2031-05-30", "2031-06-13"]);

    /* The same when the sheet's first row is left out and the report's lines follow it. */
    const late = summaryFile("Payroll Summary", LINES);

    late.workbook!.sheets[0].rows.unshift(undefined);
    delete late.workbook!.sheets[0].rows[0];

    equal(provider.recognizes(late), true);
    equal(provider.read(late).payRuns.map((payRun) => payRun.totalCents), [322950, 548261]);
  });

  test("a negative amount in parentheses is read as negative", () => {
    const lines = [
      line("06/13/2031 ", "Example, Ada", 3000, 700, 0, 300),
      line("06/13/2031 ", "Sample, Grace", -500, -100, 0, -50),
    ];

    const file = summaryFile("Payroll Summary", lines);

    /* Grace's row is a reversal, and its Total Paid is written as text in parentheses. */
    file.workbook!.sheets[0].rows[8]![5] = text("(500.00)");

    equal(provider.read(file).payRuns[0].grossCents, 250000);
  });

  test("a file with no Name column is refused", () => {
    const file = summaryFile("Payroll Summary", LINES);

    file.workbook!.sheets[0].rows[6]![3] = text("Employee");

    equal(refusal(file), "The ADP Payroll Summary has no Name column.");
  });

  test("a withdrawal of 0 cents is left out", () => {
    const read = provider.read(summaryFile("Payroll Summary", [line("06/13/2031 ", "Example, Ada", 1000, 0, 0, 0)]));

    equal(read.payRuns[0].details.withdrawals, [{ kind: WithdrawalKind.NetPay, amountCents: 100000 }]);
  });

  test("the words after a check date are the run's label and not a vendor id", () => {
    const read = provider.read(summaryFile("Payroll Summary", [
      line("06/13/2031 ", "Example, Ada", 3000, 700, 0, 300),
      line("06/13/2031  - Bonus", "Example, Ada", 500, 100, 0, 50),
    ]));

    equal(read.payRuns.map((payRun) => payRun.paidOn), ["2031-06-13", "2031-06-13"]);
    equal(read.payRuns.map((payRun) => payRun.label), [undefined, "Bonus"]);
    equal(read.payRuns.map((payRun) => payRun.vendorId), [undefined, undefined]);
  });
});
