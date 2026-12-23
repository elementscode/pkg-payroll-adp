# @elements/payroll-adp

The ADP provider for `@elements/payroll`. It reads the Payroll Summary report
of ADP RUN, downloaded as Excel (`.xlsx`), and returns one pay run for each
check date in the file.

It has no tables, no routes and no `configure`. It exports one value:

```ts
export const provider: PayrollProvider;   // provider.vendor is "adp"
```

## The file it reads

The first rows of the sheet are `Company: ...`, `Report: Payroll Summary` and
the range of check dates. `provider.read` returns
`{ report: "Payroll Summary", payRuns }`, and each pay run has the vendor
`adp`. One row holds the column headings, and the provider
finds each column by its heading. It reads these columns:

| Column | Where it goes |
|---|---|
| Check Date | `paidOn`. The label ADP writes after ` - ` in the cell, when the cell has one, is `label`. |
| Name | `details.employees`, the number of different names |
| Total Paid | `grossCents`, `details.earnings` |
| Tax Withheld | `employeeTaxesCents`, `details.employeeTaxes` |
| Deductions | `deductionsCents`, `details.deductions` |
| Net Pay | `netPayCents` |
| Employer Liability | `employerTaxesCents`, `details.employerTaxes` |
| Total Expenses | `totalCents` |

- Rows with the same check date and label are added into one pay run.
- ADP gives a pay run no id, so `vendorId` is always left out and
  `@elements/payroll` stores null. Payroll finds a stored ADP pay run by its
  vendor, check date and label. A corrected Payroll Summary with other
  amounts for the same check date and label changes the stored pay run, and
  does not add a second one.
- Every column in the table above is required. A file without one of them
  is refused with the column's name.
- An amount written as text in parentheses, such as `(500.00)`, is negative.
  Other text in an amount column is refused with the row and the text.
- A withdrawal of 0 cents is left out of `details.withdrawals`.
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
pay run has deductions. `details.withdrawals` lists net pay
(`WithdrawalKind.NetPay`) and the remaining amount, as `WithdrawalKind.Taxes`
when the pay run has no deductions and `WithdrawalKind.TaxesAndDeductions`
when it has. The file does not say how the remaining amount is split between the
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
