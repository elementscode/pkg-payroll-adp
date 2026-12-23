# @elements/payroll-adp

The ADP provider for `@elements/payroll`. It reads the Payroll Summary report
of ADP RUN, downloaded as Excel (`.xlsx`), and returns one pay run for each
check date in the file.

## Integration

Each block below is copied from the `saas` scaffold, where the build
type checks it.

### Install

```bash Terminal
elements install @elements/payroll-adp
```

`@elements/payroll` is a peer dependency, so `elements install` installs
payroll too when the app does not have it. Add payroll to the app first,
from the "Integration" section of its README.

### Config Keys

The package reads no key of `config.jsoc`. It calls no outside service, so
it needs no value in development or in production: a person downloads the
Payroll Summary from ADP and drops the file on the payroll page.

### Setup

The package has no `configure` function. The app passes the package's
`provider` to `payroll.configure` in `setup/packages.ts`. The `saas` scaffold
passes the ADP provider and the Gusto provider, and an app that uses ADP
alone writes `providers: [adp]`.

```ts setup/packages.ts
import config from "#config";
import * as payroll from "@elements/payroll";
import { provider as adp } from "@elements/payroll-adp";
import { provider as gusto } from "@elements/payroll-gusto";
import { postPayRun, repostPayRun } from "#app/shared/books/pay-runs";
import { authorizePayroll } from "#app/shared/guard";

payroll.configure(config.payroll, {
  providers: [adp, gusto],
  authorize: authorizePayroll,
  onPayRun: postPayRun,
  onPayRunChanged: (run) => repostPayRun(run),
});
```

### Routes

The package has no route and no page. A person drops an ADP file on the
payroll page of `@elements/payroll`.

### Menu

The package adds no menu entry.

### Hooks

The package has no hook of its own. It connects to `@elements/payroll`
through the `providers` hook of `payroll.configure`, shown above: payroll
gives each dropped file to the first provider that recognizes the file. The
README of `@elements/payroll` has the other hooks of that call.

## Tables

The package has no table. `@elements/payroll` stores the pay runs.

## Exports

The package exports one value:

```ts
export const provider: PayrollProvider;   // provider.vendor is "adp"
```

## File Format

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

## Totals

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
