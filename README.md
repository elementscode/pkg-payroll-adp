# @elements/payroll-adp

The ADP provider for `@elements/payroll`. It reads the Payroll Summary report
of ADP RUN, downloaded as Excel (`.xlsx`), and returns one pay run for each
check date in the file.

## Integration

### Install

```bash Terminal
elements install @elements/payroll-adp
```

`@elements/payroll` is a peer dependency. Add it to the app from the
"Integration" section of its README, which has the page a person drops an
ADP file on.

### Config Keys

The package reads no key of `config.jsoc`. It calls no ADP API and downloads
no file: a person downloads the report from ADP RUN and drops it on
payroll's page.

### Setup

The package has no `configure` function. The app passes the package's
`provider` to `payroll.configure`.

```ts setup/packages.ts
import * as payroll from "@elements/payroll";
import { provider as adp } from "@elements/payroll-adp";

payroll.configure({}, {
  providers: [adp],
  authorize: () => true,
});
```

### Routes

The package has no route and no page.

### Menu

The package adds no menu entry.

### Hooks

The package has no hook. `providers` of `payroll.configure` takes more than
one provider, such as `providers: [adp, gusto]`, and payroll gives each
dropped file to the first provider that recognizes the file.

`elements scaffold show saas` describes the saas scaffold, which uses this
package in `setup/packages.ts` and `app/pages/payroll/template.ehtml`.

## Exports

```ts
export const provider: PayrollProvider;   // provider.vendor is "adp"
```

The package has no table. `@elements/payroll` stores the pay runs.

## File Format

The first rows of the sheet are `Company: ...`, `Report: Payroll Summary` and
the range of check dates. `provider.read` returns
`{ report: "Payroll Summary", payRuns }`. One row holds the column headings,
and the provider finds each column by its heading:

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
- ADP gives a pay run no id, so `vendorId` is left out. Payroll finds a
  stored ADP pay run by its vendor, check date and label, so a corrected
  Payroll Summary changes the stored pay run and does not add a second one.
- Every column in the table is required. A file without one of them is
  refused with the column's name.
- An amount written as text in parentheses, such as `(500.00)`, is negative.
  Other text in an amount column is refused with the row and the text.
- ADP writes ` - Prior` after the check date of rows that hold an earlier
  provider's totals, loaded when the company moved to ADP. The provider
  leaves out every row with that label. Their amounts are still counted when
  the rows are checked against the Company Totals row.
- A file whose rows do not add up to its Company Totals row is refused.
- Another ADP report, such as Payroll Details, is refused with the report's
  name.

## Totals

- `totalCents` is the Total Expenses column: Total Paid plus Employer
  Liability.
- ADP takes that amount from the bank as separate debits.
  `details.withdrawals` lists net pay (`WithdrawalKind.NetPay`) and the
  remaining amount, as `WithdrawalKind.Taxes` when the pay run has no
  deductions and `WithdrawalKind.TaxesAndDeductions` when it has. A
  withdrawal of 0 cents is left out.
- The Payroll Summary has one Employer Liability column. Employer taxes and
  employer benefit contributions, such as a retirement match, are together
  in it, so both are in `employerTaxesCents` and `benefitsEmployerCents` is
  0.
