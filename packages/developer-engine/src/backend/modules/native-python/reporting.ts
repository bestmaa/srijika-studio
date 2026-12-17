export const reporting = {
  '__init__.py': String.raw`from datetime import timezone

from srijika_service.identity import Problem
from .._access import Access
from ._sale import Sale as Sale, validate


def total(access: Access, department: str, currency: str) -> int:
    validate(department, currency)
    access.check("reports.read", department)
    sql = "SELECT COALESCE(SUM(amount),0) FROM srijika_data.sales WHERE department=? AND currency=?"
    row = access.tx.one(sql, department, currency)
    if not row or type(row[0]) is not int:
        raise Problem(500, "Invalid total.")
    return row[0]


def post(access: Access, sale: Sale) -> None:
    sale.check()
    access.check("reports.write", sale.department)
    sql = "INSERT INTO srijika_data.sales(ticket,department,currency,category,amount,occurred) "
    timestamp = sale.occurred.astimezone(timezone.utc).isoformat(timespec="milliseconds")
    access.tx.execute(sql + "VALUES(?,?,?,?,?,?)", sale.ticket, sale.department, sale.currency,
                      sale.category, sale.amount, timestamp.replace("+00:00", "Z"))
`,
  '_sale.py': String.raw`from dataclasses import dataclass
from datetime import datetime
import re

from srijika_service.identity import Problem, text


def validate(department: str, currency: str) -> None:
    text({"department": department}, "department", 128)
    if type(currency) is not str or not re.fullmatch("[A-Z]{3}", currency):
        raise Problem(400, "Invalid currency.")


@dataclass(frozen=True)
class Sale:
    ticket: str
    department: str
    currency: str
    category: str
    amount: int
    occurred: datetime

    def check(self) -> None:
        validate(self.department, self.currency)
        text({"ticket": self.ticket}, "ticket", 128)
        text({"category": self.category}, "category", 128)
        if not self.category[0].isalnum() or not re.fullmatch(r"[\w -]+", self.category):
            raise Problem(400, "Invalid category.")
        if type(self.amount) is not int or not -(2**31) <= self.amount < 2**31 or self.occurred.utcoffset() is None:
            raise Problem(400, "Invalid sale.")
`,
};
