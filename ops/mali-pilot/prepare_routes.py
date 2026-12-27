"""Generate private candidates only. Never edit a loaded vhost or restart a service."""
import argparse
import ast
import hashlib
import ipaddress
import os
from pathlib import Path
import re
import stat

SITE = "posts.grupomali.com.br"
OLD = "postiz-app.aireset.com.br"
HOOK = "/api/public/ig-webhook"
READ = "RewriteCond %{REQUEST_METHOD} ^(?:GET|HEAD)$"
SHARE = '\n'.join([
    READ, 'RewriteCond %{QUERY_STRING} "(?:^|&)share=true(?:&|$)" [NC]',
    'RewriteRule ^/?p/([a-zA-Z0-9_-]+)$ https://' + OLD + '/p/$1 [R=302,L]'])
SOCIAL = '\n'.join([
    READ, 'RewriteRule ^/?(integrations/social/[a-zA-Z0-9_-]+|integrations/connect/[a-zA-Z0-9_-]+)$ https://' + OLD + '/$1 [R=302,L]'])
LEGACY_PROXY = (
    '^/[.]well-known/((?:oauth-protected-resource|oauth-authorization-server|openid-configuration)(?:/[a-zA-Z0-9_-]+)?/?)$',
    '^/(mcp-oauth(?:-dynamic|-chatgpt|-claude)?/?)$',
    '^/api/(mcp(?:-oauth(?:-dynamic|-chatgpt|-claude)?)?|oauth/(?:token|register|userinfo)|public/ig-webhook)/?$',
)


def check(ok):
    if not ok:
        raise ValueError("Unexpected routing or file ownership. Review the current configuration.")


def replace(text, before, after):
    check(text.count(before) == 1)
    return text.replace(before, after)


def relay(text):
    # Reject ambiguous assignments or a second reference in the program.
    doc = ast.parse(text)
    variables = [node for node in ast.walk(doc) if isinstance(node, ast.Name)
                 and node.id == 'POSTIZ_URL' and isinstance(node.ctx, ast.Store)]
    check(len(variables) == 1 and text.count(OLD) == 1)
    before = "POSTIZ_URL = 'https://" + OLD + HOOK + "'"
    check(text.splitlines()[variables[0].lineno - 1] == before)
    candidate = replace(text, before, before.replace(OLD, SITE))
    ast.parse(candidate)
    return candidate


def vhost(text, changes):
    check(changes and set(changes) <= {"social", "shares", "direct", "drain"})
    check(len(changes) == len(set(changes)))
    check('RewriteCond %{HTTP_HOST} !^posts[.]grupomali[.]com[.]br(?::443)?$ [NC]' in text)
    check('ProxyPass "/.well-known/acme-challenge/" "!"' in text)
    # Reuse the existing, private gateway, never an operator-supplied URL.
    found = re.findall(r'^ProxyPass "/" "(http://([0-9.]+):8080)/" connectiontimeout=4 timeout=135 retry=0$', text, re.M)
    check(len(found) == 1)
    gateway, host = found[0]
    addr = ipaddress.IPv4Address(host)
    check(any(addr in ipaddress.ip_network(net) for net in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")))
    hook = "RewriteCond %{REQUEST_METHOD} =POST\nRewriteRule ^/?api/public/ig-webhook$ " + gateway + HOOK + " [P,L]"
    check(text.count(hook) == 1)
    marker = "# Begin Mali handoff"
    check(marker not in text)
    if "social" in changes:
        # New, namespaced challenges only. Old sessions can still finish.
        inserted = [
            marker + " social",
            "RewriteCond %{REQUEST_METHOD} =GET",
            "RewriteRule ^/?(integrations/connect/mali_[a-f0-9]{64})$ " + gateway + "/$1 [P,L]",
            "RewriteCond %{REQUEST_METHOD} =GET",
            'RewriteCond %{QUERY_STRING} "(?:^|&)state=mali_[a-f0-9]{64}(?:&|$)"',
            "RewriteRule ^/?(integrations/social/(?:instagram|youtube|gmb|x))$ " + gateway + "/$1 [P,L]",
        ]
        text = replace(text, SOCIAL, "\n".join(inserted + [SOCIAL]))
    if "shares" in changes:
        text = replace(text, SHARE, marker + " shares\n# Authenticated post links use the existing gateway.")
    if "direct" in changes:
        first = 'ProxyPassMatch "^/((?:api/)?mcp-oauth-dynamic/?'
        check(text.count(first) == 1)
        direct = 'ProxyPassMatch "^/(api/mcp/?|(?:api/)?[.]well-known/oauth-protected-resource/api/mcp/?)$" "' + gateway + '/$1" retry=0 timeout=150'
        text = replace(text, first, marker + " direct\n" + direct + "\n" + first)
        check(text.index(direct) < text.index(LEGACY_PROXY[-1]))
    if "drain" in changes:
        # For separate review after proving no legacy sessions or consumers remain.
        check(set(changes) == {"social", "shares", "direct", "drain"})
        text = replace(text, SOCIAL, "# Expired legacy connection requests now fail closed.")
        for pattern in LEGACY_PROXY:
            prefix = 'ProxyPassMatch "' + pattern + '" "http://127.0.0.1:'
            lines = [line for line in text.splitlines() if line.startswith(prefix)]
            check(len(lines) == 1)
            text = replace(text, lines[0], '# Legacy machine proxy retired.')
        check(not any(OLD in line or '127.0.0.1:' in line for line in text.splitlines()
                      if not line.lstrip().startswith('#')))
    check(text.count(hook) == 1)
    return text


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    parser.add_argument("digest")
    parser.add_argument("changes", nargs="+")
    args = parser.parse_args()
    private = args.directory.stat()
    check(args.directory.resolve() == args.directory and args.directory != Path("/") and
          stat.S_ISDIR(private.st_mode) and private.st_uid == os.getuid() and not private.st_mode & 0o077)
    check(args.source.resolve() == args.source and args.source.is_file())
    data = args.source.read_bytes()
    check(len(data) < 250000 and hashlib.sha256(data).hexdigest() == args.digest)
    if args.changes == ['relay']:
        result = relay(data.decode())
        target = 'relay.py.next'
    else:
        result = vhost(data.decode(), args.changes)
        target = 'vhost_ssl.conf.next'
    os.umask(0o077)
    with (args.directory / target).open('xb') as fh:
        fh.write(result.encode())
        fh.flush()
        os.fsync(fh.fileno())
    print(target, hashlib.sha256(result.encode()).hexdigest())


if __name__ == '__main__':
    main()
