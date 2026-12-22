# @elements/payroll-adp

The ADP provider for `@elements/payroll`. It reads the Payroll Summary report
of ADP RUN, downloaded as Excel (`.xlsx`), and returns one pay run for each
check date in the file.

It has no tables, no routes and no `configure`. It exports one value:

```ts
export const provider: PayrollProvider;   // provider.name is "adp"
```

## The file it reads

The first rows of the sheet are `Company: ...`, `Report: Payroll Summary` and
the range of check dates. One row holds the column headings, and the provider
finds each column by its heading. It reads these columns:

| Column | Where it goes |
|---|---|
| Check Date | `payDate` and `checkDate` |
| Name | `details.employees`, the number of different names |
| Total Paid | `grossCents`, `details.earnings` |
| Tax Withheld | `employeeTaxesCents`, `details.employeeTaxes` |
| Deductions | `deductionsCents`, `details.deductions` |
| Net Pay | `netPayCents` |
| Employer Liability | `employerTaxesCents`, `details.employerTaxes` |
| Total Expenses | `totalCents` |

- Rows with the same check date are added into one pay run.
- ADP writes ` - Prior` after the check date of rows that hold an earlier
  provider's totals, loaded when the company moved to ADP. The provider leaves
  out every row with that label. Their amounts are still counted when the
  rows are checked against the Company Totals row.
- A file whose rows do not add up to its Company Totals row is refused.
- Another ADP report, such as Payroll Details, is refused with the report's
  name. No sample of another report was on hand, so no other layout is read.

## The total

`totalCents` is the Total Expenses column: Total Paid plus Employer
Liability. ADP takes that amount from the bank as separate debits: net pay,
then taxes, then deductions together with the employer's contribution when the
pay run has deductions. `details.withdrawals` lists net pay and the remaining
amount. The file does not say how the remaining amount is split between the
tax debit and the deductions debit.

The Payroll Summary has one Employer Liability column. Employer taxes and
employer benefit contributions, such as a retirement match, are together in
it, so both are in `employerTaxesCents` and `benefitsEmployerCents` is 0.

## The app's index.ts

The `configure` call goes in the app's `setup/packages.ts`, which every process runs: the web server, the job
worker and tests. The routes go in `index.ts`.

```ts
import * as payroll from "@elements/payroll";
import { provider as adp } from "@elements/payroll-adp";

payroll.configure(config.payroll, { providers: [adp] });
```
