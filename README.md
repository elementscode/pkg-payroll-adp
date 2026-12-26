# @elements/payroll-adp

The ADP provider for `@elements/payroll`. It reads the Payroll Summary report
of ADP RUN, downloaded as Excel (`.xlsx`), and returns one pay run for each
check date in the file.

Install [Elements](https://elements.dev), then add this package to your app:

```bash Terminal
elements install @elements/payroll-adp
```

Or tell your agent to add `@elements/payroll-adp` to your app.

## Integration

### Install

```bash Terminal
elements install @elements/payroll-adp
```

`@elements/payroll` is a peer dependency. Set it up first, from Integration
in its README, which has the page a person drops an ADP file on.

### Config Keys

None. The package reads the file a person downloaded from ADP.

### Setup

The app passes the package's `provider` to `payroll.configure`.

```ts setup/packages.ts
import * as auth from "@elements/auth";
import * as payroll from "@elements/payroll";
import { PayrollAction } from "@elements/payroll/models";
import { provider as adp } from "@elements/payroll-adp";

payroll.configure({}, {
  providers: [adp],
  authorize: (action) => {
    switch (action) {
      case PayrollAction.Read:
      case PayrollAction.Import:
        auth.requireRoles(["finance"]);

        return true;

      default:
        return false;
    }
  },
});
```

### Routes

The Pay Runs page of `@elements/payroll` is where a person drops the file.

### Menu

The menu entry is the Pay Runs page of `@elements/payroll`.

### Hooks

`providers` takes more than one provider, such as
`providers: [adp, gusto]`, and payroll gives each dropped file to the first
provider that recognizes the file.
`elements scaffold show saas` describes an app with `@elements/payroll-adp`.

## Exports

`provider: PayrollProvider`, whose `vendor` is `"adp"`. `@elements/payroll`
stores the pay runs.

## File Format

`provider.read` returns `{ report: "Payroll Summary", payRuns }`. The
provider finds each column by its heading, and refuses a file without one
of them with the column's name:

| Column | Where it goes |
|---|---|
| Check Date | `paidOn`. The label ADP writes after ` - ` in the cell is `label`. |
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
- An amount written as text has a `.` before the cents and may have a `$`
  and a comma between groups of three digits: `1,234.56`. In parentheses or
  after a `-`, such as `(500.00)`, it is negative, and an empty cell is 0.
  Other text in an amount column, such as `1.234,56`, is refused with the
  row and the text.
- Rows with the label `Prior` hold an earlier provider's totals, and the
  provider leaves them out.
- A file whose rows do not add up to its Company Totals row is refused.
- Another ADP report, such as Payroll Details, is refused with the report's
  name.

## Totals

- `totalCents` is Total Paid plus Employer Liability. ADP takes that amount
  from the bank as separate debits. `details.withdrawals` lists net pay
  (`WithdrawalKind.NetPay`) and the remaining amount, as
  `WithdrawalKind.Taxes` when the pay run has no deductions and
  `WithdrawalKind.TaxesAndDeductions` when it has. A withdrawal of 0 cents
  is left out.
- Employer taxes and employer benefit contributions, such as a retirement
  match, are together in the Employer Liability column, so both are in
  `employerTaxesCents` and `benefitsEmployerCents` is 0.
