export const access = String.raw`from dataclasses import dataclass
from uuid import UUID

from srijika_service.identity import Problem, Transaction, User
from srijika_service.roles import Roles


@dataclass(frozen=True)
class Access:
    tx: Transaction
    roles: Roles
    user: User | None

    def check(self, code: str = "", department: str = "global") -> User:
        user = self.user
        if user is None:
            raise Problem(401, "Sign in first.")
        sql = "SELECT username,owner FROM srijika_data.accounts WHERE id=? AND active=1"
        row = self.tx.one(sql, user.id)
        if row != (user.username, int(user.owner)):
            raise Problem(403, "Access denied.")
        if not user.owner and (not code or not self.roles.allows(self.tx, user, code, department)):
            raise Problem(403, "Access denied.")
        return user

def identifier(value: str) -> str:
    try:
        if type(value) is str:
            return str(UUID(value))
    except ValueError:
        pass
    raise Problem(400, "Invalid identifier.")
`;
