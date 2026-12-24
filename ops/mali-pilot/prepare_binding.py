"""Prepare one additional existing pilot reviewer binding. No account or live file writes."""
import json
import re
import sys


class Pending(Exception):
    pass


def need(value, why):
    if not value:
        raise Pending(why)


def email_ok(email):
    return (isinstance(email, str) and email == email.lower() and len(email) <= 254
            and re.fullmatch(r'[^@\s|:]+@[a-z0-9.-]+\.[a-z]{2,}', email))


def candidate(alias, approved_email, aliases, domains, current, members, identities):
    """All records come from the operator's two read-only snapshots, never from the browser."""
    need(len(aliases) == 2 and len(set(aliases.values())) == 2 and alias in aliases, 'alias')
    need(all(email_ok(v) for v in aliases.values()), 'aliases')
    need(email_ok(approved_email) and approved_email.rsplit('@', 1)[1] in domains, 'corporate_address')
    need(len(current) == 1, 'unexpected_enrollment_count')
    need(len(members) == 2 and {r[1] for r in members} == set(aliases.values()), 'local_members')
    need(len({r[0] for r in members}) == 2, 'ambiguous_local_member')
    member_by_mail = {mail: uid for uid, mail in members}
    remaining = set(aliases.values()) - {aliases[alias]}
    previous = current[0]
    need(set(previous) == {'email', 'localEmail', 'sub', 'userId'}
         and previous['localEmail'] in remaining
         and previous['userId'] == member_by_mail[previous['localEmail']]
         and previous['email'] != approved_email, 'preserve_other_account')
    matches = [(subject, mail) for subject, mail in identities
               if subject == previous['sub'] or mail == previous['email']]
    need(matches == [(previous['sub'], previous['email'])], 'existing_subject_mismatch')
    selected = [subject for subject, mail in identities if mail == approved_email]
    need(len(selected) == 1, 'awaiting_unique_verified_workspace_identity')
    subject = selected[0]
    need(re.fullmatch(r'[A-Za-z0-9_-]{1,128}', subject)
         and sum(1 for key, _ in identities if key == subject) == 1, 'ambiguous_subject')
    need(subject != previous['sub'] and approved_email != previous['localEmail']
         and previous['email'] != aliases[alias], 'subject_collision')
    return current + [{'sub': subject, 'email': approved_email, 'localEmail': aliases[alias],
                       'userId': member_by_mail[aliases[alias]]}]


if __name__ == '__main__':
    # Used through a root-owned server wrapper. Input and output remain private pipes.
    try:
        need(not sys.stdin.isatty() and not sys.stdout.isatty(), 'private_pipes_required')
        values = json.load(sys.stdin)
        records = candidate(**values)
        json.dump(records, sys.stdout)
    except Pending as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(2)
    except Exception:
        print('invalid_private_snapshot', file=sys.stderr)
        sys.exit(3)
