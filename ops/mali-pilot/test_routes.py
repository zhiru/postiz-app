import unittest
import re
import prepare_routes as p


def sample():
    gateway = "http://10.0.0.8:8080"
    return "\n".join([
        'RewriteCond %{HTTP_HOST} !^posts[.]grupomali[.]com[.]br(?::443)?$ [NC]',
        'RewriteCond %{REQUEST_METHOD} =POST',
        'RewriteRule ^/?api/public/ig-webhook$ ' + gateway + p.HOOK + ' [P,L]',
        p.SOCIAL, p.SHARE,
        'ProxyPass "/.well-known/acme-challenge/" "!"',
        'ProxyPassMatch "^/((?:api/)?mcp-oauth-dynamic/?)$" "' + gateway + '/$1"',
        *['ProxyPassMatch "' + pattern + '" "http://127.0.0.1:3000/api/$1"'
          for pattern in p.LEGACY_PROXY],
        'ProxyPass "/" "' + gateway + '/" connectiontimeout=4 timeout=135 retry=0',
    ])


def verify_bridge(api):
    """Exercise the reviewed private bridge in a disconnected test container."""
    from tempfile import TemporaryDirectory
    import json
    import secrets
    key = secrets.token_bytes(32)
    mime = 'application/json'
    def event(*rows):
        return json.dumps({'object': 'instagram', 'entry': rows}).encode()
    allowed = {'id': '12345', 'changes': [{'field': 'comments', 'value': {'id': '88888'}}]}
    other = {'id': '67890', 'changes': [{'field': 'comments', 'value': {'id': '99999'}}]}
    story = {'id': '12345', 'changes': [{'field': 'story_insights', 'value': {}}]}
    accepted = []
    def transport(url, method, body, headers):
        assert method == 'POST'
        assert headers['X-Hub-Signature-256'] == api.sign(key, body)
        assert headers['Content-Type'] == mime
        accepted.append((url, json.loads(body)['entry']))
        return (200, b'', mime)
    with TemporaryDirectory() as d:
        store = api.Store(d, key, {'12345'})
        try:
            packet = event(allowed, other)
            signature = api.sign(key, packet)
            try:
                store.accept(packet + b' ', signature, mime)
                raise AssertionError('Changed bytes accepted')
            except api.Rejected:
                pass
            assert store.accept(packet, signature, mime)
            assert not store.accept(packet, signature, mime)
            assert api.deliver(store, 'hermes', transport)
            assert api.deliver(store, 'postiz', transport)
            assert not api.deliver(store, 'postiz', transport)
            assert accepted == [(api.HERMES_URL, [allowed, other]), (api.POSTIZ_URL, [allowed])]
            assert api.POSTIZ_URL == 'https://' + p.SITE + p.HOOK
            assert store.accept(event(story), api.sign(key, event(story)), mime)
            assert not api.deliver(store, 'hermes', transport)
            assert api.deliver(store, 'postiz', transport)
            assert accepted[-1] == (api.POSTIZ_URL, [story])
        finally:
            store.close()
        again = api.Store(d, key, {'12345'})
        try:
            assert not again.accept(packet, signature, mime)
            assert again.health()['pending'] == again.health()['dead'] == 0
        finally:
            again.close()


class TestRoutes(unittest.TestCase):
    def test_one_responsibility_at_a_time(self):
        initial = sample()
        shares = p.vhost(initial, ['shares'])
        self.assertNotIn(p.SHARE, shares)
        self.assertIn(p.SOCIAL, shares)
        social = p.vhost(initial, ['social'])
        self.assertIn(p.SHARE, social)
        self.assertLess(social.index('state=mali_'), social.index(p.SOCIAL))
        direct = p.vhost(initial, ['direct'])
        self.assertIn(p.SOCIAL, direct)
        self.assertIn(p.SHARE, direct)
        proxy = re.search(r'ProxyPassMatch "([^"]+)"', direct)[1]
        for uri in ['/api/mcp','/api/mcp/','/.well-known/oauth-protected-resource/api/mcp']:
            self.assertTrue(re.fullmatch(proxy, uri))
        for uri in ['/api/mcp/foo', '/api/mcp?token=example', '/api/mcpX', '/api/oauth/userinfo']:
            self.assertFalse(re.fullmatch(proxy, uri))
        drained = p.vhost(initial, ['direct','shares','social','drain'])
        self.assertNotIn(p.OLD, drained)
        self.assertNotIn("127.0.0.1:", drained)
        self.assertEqual(drained.count("acme-challenge"), 1)
        self.assertEqual(drained.count("RewriteRule ^/?api/public/ig-webhook"), 1)

    def test_refuse_drift(self):
        initial = sample()
        for text in [initial + p.SHARE, initial.replace('10.0.0.8', '1.1.1.1'),
                     initial.replace('acme-challenge', 'other'), initial.replace(p.HOOK, '/wrong'),
                     p.vhost(initial, ['direct']), initial.replace(p.SITE.replace('.', '[.]'), 'other')]:
            with self.assertRaises(ValueError):
                p.vhost(text, ['shares'])
        with self.assertRaises(ValueError):
            p.vhost(initial, ['drain'])

    def test_only_the_post_destination_changes(self):
        relay = ("HERMES_URL = 'http://localhost/fixture'\nPOSTIZ_URL = 'https://" + p.OLD +
                 p.HOOK + "'\nDESTINATIONS = ('hermes', 'postiz')\n")
        self.assertEqual(p.relay(relay), relay.replace(p.OLD, p.SITE))
        for broken in [relay + relay, p.relay(relay), relay.replace(p.HOOK, '/wrong')]:
            with self.assertRaises(ValueError):
                p.relay(broken)


if __name__ == '__main__':
    unittest.main()
