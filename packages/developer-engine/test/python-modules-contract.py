from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
import sys

root = Path(sys.argv[1])
sys.path[:0] = [sys.argv[2], str(root / "src")]
from main import attach
from shared.modules import Access, PERMISSIONS, file_upload, inventory, notifications, providers, reporting, settings
from srijika_service import ROUTES, create_service
from srijika_service.identity import Problem, Store, User
from srijika_service.roles import Roles
from srijika_service.sqlite import open_local


@contextmanager
def denied(status):
    try:
        yield
    except Problem as error:
        assert error.status == status
    else:
        raise AssertionError("Missing refusal")


class Substitute:
    def __init__(self):
        self.files = {}
        self.jobs = set()
        self.messages = []
        self.value = None
        self.hits = 0

    def create(self, key, data):
        assert key not in self.files
        self.files[key] = data

    def delete(self, key):
        del self.files[key]

    def read(self, key):
        self.hits += 1
        return self.value

    def write(self, key, value, ttl_ms):
        assert ttl_ms == 5000
        self.value = value

    def send(self, recipient, message, identifier):
        self.messages.append((recipient, message, identifier))

    def enqueue(self, identifier):
        self.jobs.add(identifier)


with open_local(root, ROUTES) as db:
    assert isinstance(db, Store)
    service = create_service(db)
    roles = Roles(service, permissions=PERMISSIONS)
    assert any(r.path.endswith("/roles/list") for r in attach(service, root, "https://example.org").routes)
    other = Substitute()
    with db.identity_transaction() as tx:
        add = "INSERT INTO srijika_data.accounts(username, verifier, active, owner) VALUES(?,?,1,?) RETURNING id"
        owner = User(tx.one(add, "owner", "test", 1)[0], "owner", True)
        worker = User(tx.one(add, "worker", "test", 0)[0], "worker", False)
        access = Access(tx, roles, owner)
        staff = Access(tx, roles, worker)
        assert settings.read(access)["theme"] == "light"
        settings.save(access, "theme", "dark")
        assert settings.read(access, providers.cache())["theme"] == "dark"
        assert settings.read(access, other) == settings.read(access, other) == settings.read(access)
        saved = other.value
        settings.save(access, "theme", "system")
        assert settings.read(access, other)["theme"] == "system"
        assert other.value != saved
        other.value = "forged"
        assert settings.read(access, other) == settings.read(access)
        before = other.hits
        with denied(401):
            settings.read(Access(tx, roles, None), other)
        with denied(403):
            settings.read(staff)
        with denied(403):
            settings.read(staff, other)
        assert before == other.hits
        tx.execute("INSERT INTO srijika_data.stock_units(name,places) VALUES('portion',0)")
        tx.execute("INSERT INTO srijika_data.stock_items(sku,unit,minimum) VALUES('RICE','portion',3)")
        tx.execute("INSERT INTO srijika_data.stock_locations(name) VALUES('hall')")
        inventory.move(access, "batch", "RICE", "hall", 12)
        inventory.move(access, "batch", "RICE", "hall", 12)
        with denied(409):
            inventory.move(access, "batch", "RICE", "hall", 2)
        with denied(409):
            inventory.move(access, "loss", "RICE", "hall", -20)
        with denied(403):
            inventory.balance(staff, "RICE", "hall")
        department = tx.one("INSERT INTO srijika_data.departments(name) VALUES('hall') RETURNING id")[0]
        role = tx.one("INSERT INTO srijika_data.roles(name) VALUES('reader') RETURNING id")[0]
        tx.execute("INSERT INTO srijika_data.memberships(account,role,department) VALUES(?,?,?)",
                   worker.id, role, department)
        for code in ("inventory.read", "reports.read"):
            tx.execute("INSERT INTO srijika_data.permissions(role,code) VALUES(?,?)", role, code)
        assert inventory.balance(staff, "RICE", "hall") == 12
        with denied(403):
            inventory.move(staff, "order", "RICE", "hall", -2)
        reporting.post(access, reporting.Sale("order", "hall", "INR", "food", 1200, datetime.now(timezone.utc)))
        assert reporting.total(staff, "hall", "INR") == 1200
        with denied(403):
            reporting.total(staff, "other", "INR")
        tx.execute("DELETE FROM srijika_data.permissions WHERE role=?", role)
        with denied(403):
            reporting.total(staff, "hall", "INR")
        for store in (other, providers.files()):
            pending = file_upload.Pending()
            record = file_upload.upload(access, store, pending, "text/plain", b"menu")
            assert pending.keys[0] != record.id
            assert file_upload.metadata(access, record.id) == record
            with denied(403):
                file_upload.metadata(staff, record.id)
        with denied(400):
            file_upload.upload(access, other, file_upload.Pending(), "text/plain", b"x" * 524289)
        notice = notifications.enqueue(access, worker.id, "order", "Ready")
        assert notice and notifications.enqueue(access, worker.id, "order", "Ready") == notice
        with denied(409):
            notifications.enqueue(access, worker.id, "order", "Changed")

    pending = file_upload.Pending()
    with denied(400):
        with db.identity_transaction() as tx:
            access = Access(tx, roles, owner)
            file_upload.upload(access, other, pending, "text/plain", b"sample")
            notifications.enqueue(access, worker.id, "rollback", "Cancelled")
            settings.save(access, "theme", "invalid")
    assert len(other.files) == 2
    pending.discard(other)
    assert list(other.files.values()) == [b"menu"]
    assert notifications.publish(db, roles, owner, providers.queue()) == 1
    assert notifications.publish(db, roles, owner, other) == 1
    assert other.jobs == {notice}
    with db.identity_transaction() as tx:
        access = Access(tx, roles, owner)
        assert notifications.deliver(access, other, notice) == "sent"
        assert notifications.deliver(access, other, notice) == "idle"
        assert other.messages == [(worker.id, "Ready", notice)]
        saved = notifications.enqueue(access, worker.id, "review", "Test")
    with db.identity_transaction() as tx:
        access = Access(tx, roles, owner)
        assert notifications.deliver(access, providers.delivery(), saved) == "sent"
        before = other.hits
        tx.execute("UPDATE srijika_data.accounts SET active=0 WHERE id=?", owner.id)
        with denied(403):
            settings.read(access, other)
        with denied(403):
            settings.read(access)
        assert before == other.hits
    with denied(403):
        notifications.publish(db, roles, owner, other)
print("Verified Python modules, live permissions and alternate providers.")
