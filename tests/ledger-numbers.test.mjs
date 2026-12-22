import assert from "node:assert/strict";
import { readArithmetic } from "../lib/arith.js";

function verify(note, terms, total) {
  const {groups,notes}=readArithmetic(note);
  assert.equal(groups.length,1,note);
  const [group]=groups;
  assert(!group.printed);
  assert.deepEqual(group.terms.map(t=>t.value),terms);
  assert.equal(group.total.value,total);
  assert.equal(Math.round(100*terms.reduce((a,b)=>a+b,0)),Math.round(100*total));
  return {group,notes};
}

const library=verify("Fund 824 reports opening 674 + Library Impact Fee 3,622 + interest 13 = closing 4,309 and additions 3,635.",[674,3622,13],4309);
assert.match(library.group.terms[0].label,/Fund 824/);
const schedule="The independently published FY 2023-24 ACFR, PDF page 150/printed 132, agrees on charges 38,361 and investment 1,268, equal to annual gains 373 plus interest 895.";
const comparison=verify("Fund 824 reports opening 4,309 + Library Impact Fee 38,361 + unrealized gains 373 + interest 895 = closing 43,938 and additions 39,629. "+schedule,[4309,38361,373,895],43938);
assert(comparison.notes.includes(schedule));
for (const [receipt,interest,total] of [["0","558","558"],["0","487","487"],["68,771","453","69,224"]]) {
  const number=s=>Number(s.replaceAll(",",""));
  const account=verify(`Actual column. Account 4501 receipts of ${receipt} plus account 4405 interest of ${interest} equal fund revenue of ${total} before transfers.`,[number(receipt),number(interest)],number(total));
  assert.deepEqual(account.group.terms.map(t=>t.label),["Account 4501 receipts","Account 4405 interest"]);
}
const hilmar=verify("Fund 03785 + Fund 03779 + Fund 03764 = Total fees. $9,594.00 + $3,198.00 + $1,179.75 = $13,971.75.",[9594,3198,1179.75],13971.75);
assert.deepEqual(hilmar.group.terms.map(t=>t.label),["Fund 03785","Fund 03779","Fund 03764"]);
// A bare amount after a label ending in "Fund" is still a valid dollar value.
verify("Road Fund 824 + Interest 100 = total revenue 924.",[824,100],924);
verify("Road Fund $824 + Interest $100 = total revenue $924.",[824,100],924);
console.log("Fund identifiers, page references, actual fees, interest and reported totals verified.");
