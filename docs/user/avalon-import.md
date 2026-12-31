# Bringing records into a Space

A Space can take in what you kept somewhere else: a spreadsheet, a list from another system, or a
bank statement. You need to be allowed to add to that list.

## Ask an agent to do it

Send an agent the file, or paste the list, and say where it goes: "This is our invoice register, put
it in." It reads the rows, settles what the file says plainly, and posts one card with the totals,
what comes with them and what it left out. Nothing is added until you tap it. The numbers, dates,
stages and payments they had come in with them, cancelled ones too, and one **Undo** under
**Earlier imports** takes all of it back.

## Import a list

Open the Space's own menu (**…** at the top) and choose **Import**. You pick which list the rows go to.

Already have the spreadsheet in a chat or in Files, or in another app on your phone? Choose **Import
to a Space** on it, or share it into Avalon Flow, and pick where its rows go. On a phone, press and
hold the message it came in.

1. **Choose the rows.** Drop a CSV file, or paste cells you copied from a spreadsheet. The first
   row names the columns. One import takes up to 20,000 rows and 10 MB, so split a longer list into
   several files.
2. **Match columns.** Each column is matched to a field by its name. Change any that are wrong, or
   leave a column out.
3. **Answer what the file can't say.** You are asked only when it matters:
   - **Date order**, when a day like 03/04/2026 could be read two ways.
   - **Decimal mark**, when an amount like 1.250 could be read two ways.
   - **An amount with a comma**, when `1,200` in a CSV file or paste could also be two columns.
   - **Currency**, when amounts have none.
   - **Choose which record each link means**, when a name fits more than one record.
4. **Settle look-alikes.** Rows under **These may be here already** look like records you have.
   Add each one anyway, or skip it.
5. **Fix or skip the rest.** A row that breaks one of the Space's rules says why. Change it in
   place, or skip it.
   For a company in India, a state can be written by its name or its code. One that can't be matched
   is listed with the nearest names.

Old invoices, quotes and the like keep the numbers they had: match that column to **Number**. A row with a
number comes in as already issued or sent, so it needs what that step asks for, such as the day it was
issued. The next number the app gives comes after the highest one you bring in. Leave the column out
and the rows come in as drafts.

Names that aren't here yet, such as a new client on an invoice, are listed together. Choose **Add
all** to bring them in with the rows, and match columns such as their address or tax number to them.
What belongs to a row can come in beside it as well: match a column to **Payment's amount** and each
row's payment is added with its invoice.

Nothing is added until every row fits or is skipped. Then all the rows go in together. You can leave
the page meanwhile: it goes on, and shows under **Earlier imports** when it is done, or as **Not
added** if it couldn't finish. What was already late in the file reminds nobody; what comes due later does.

## A bank or card statement

Choose the PDF, CSV or Excel file your bank gives you. Its rows are read into the same table, and
you match the columns as for any list. The page says whether the rows add up to the statement's own
opening and closing balances. If those balances contradict each other, or a line can't be read, the rest
still comes in and the page tells you what to check.

If the file opens with a password, you are asked for it. It is used once and not kept.

A scanned statement has no text to read. Ask your bank for the file it lets you download.

In the ready-made Bank, an account's balance is the bank's own figure from whichever is newer: the
last statement you confirmed, or the last mail that is only about the balance, such as a daily one. A
mail about a payment keeps the balance it prints but doesn't move the account's, because whoever paid
may have written part of it. **Balance from** says when. To have the bank's mail read, set it up under
**Manage → From mail**.

## Undo an import

**Undo this import** takes back the rows it added. **Earlier imports** has the same for the ones
before it. A record someone has changed since, or that another record still needs, stays, and the
page says which and why.

## What an import doesn't do

- It brings no files. Add them to the records afterwards.
- It never changes a record you already have.
