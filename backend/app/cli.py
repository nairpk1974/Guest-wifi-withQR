"""Operator CLI.  docker compose exec backend python -m app.cli <command>

  create-superadmin <username> "<Full Name>"   create the first Super Administrator (prints temp password)
  reset-mfa <username>                          clear MFA for a locked-out administrator
  reset-password <username>                     temporary password + unlock (forgets remembered PCs)
"""
import secrets
import sys

from sqlalchemy import select

from .db import SessionLocal
from .models import AuditLog, Role, User
from .security import hash_password


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__)
        return 1
    db = SessionLocal()
    cmd = argv[1]
    if cmd == "create-superadmin" and len(argv) == 4:
        username = argv[2].lower()
        if db.scalar(select(User).where(User.username == username)):
            print("User already exists")
            return 1
        temp = "Tmp-" + secrets.token_urlsafe(12) + "9a"
        db.add(User(username=username, full_name=argv[3], role=Role.super_admin, password_hash=hash_password(temp),
                    must_change_password=True))
        db.add(AuditLog(action="user.created_cli", entity_type="user", details={"username": username}))
        db.commit()
        print(f"Created super admin '{username}'. Temporary password: {temp}")
        print("You will be asked to change it and enrol MFA at first sign-in.")
        return 0
    if cmd == "reset-mfa" and len(argv) == 3:
        u = db.scalar(select(User).where(User.username == argv[2].lower()))
        if not u:
            print("No such user")
            return 1
        u.mfa_enabled = False
        u.mfa_secret_enc = None
        from .security import forget_trusted_devices
        forget_trusted_devices(db, u.id)
        db.add(AuditLog(action="user.mfa_reset_cli", entity_type="user", entity_id=str(u.id)))
        db.commit()
        print("MFA cleared; user must enrol again at next sign-in.")
        return 0
    if cmd == "reset-password" and len(argv) == 3:
        u = db.scalar(select(User).where(User.username == argv[2].lower()))
        if not u:
            print("No such user")
            return 1
        temp = "Tmp-" + secrets.token_urlsafe(12) + "9a"
        u.password_hash = hash_password(temp)
        u.must_change_password = True
        u.failed_logins = 0
        u.locked_until = None
        u.is_active = True
        from .models import AdminSession
        from .security import forget_trusted_devices
        for s in db.scalars(select(AdminSession).where(AdminSession.user_id == u.id)):
            db.delete(s)
        forget_trusted_devices(db, u.id)
        db.add(AuditLog(action="user.password_reset_cli", entity_type="user", entity_id=str(u.id)))
        db.commit()
        print(f"Temporary password for '{u.username}': {temp}")
        print("You will be asked to change it at the next sign-in.")
        return 0
    print(__doc__)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
