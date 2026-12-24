from copy import deepcopy
from unittest import TestCase, main
from prepare_binding import candidate, Pending

class TestBinding(TestCase):
    def setUp(self):
        self.args = dict(
            alias='two', approved_email='two@workspace.test',
            aliases={'one':'one@workspace.test', 'two':'two@local.test'},
            domains=['workspace.test'],
            current=[{'sub':'person1','email':'one@workspace.test','localEmail':'one@workspace.test','userId':'u1'}],
            members=[('u1','one@workspace.test'),('u2','two@local.test')],
            identities=[('person1','one@workspace.test'),('person2','two@workspace.test')])

    def test_separate_local_email_preserves_both_accounts(self):
        before = deepcopy(self.args)
        result = candidate(**self.args)
        self.assertEqual(self.args, before)
        self.assertEqual(result[0],before['current'][0])
        self.assertEqual(result[1], dict(sub='person2', email='two@workspace.test',
                                        userId='u2', localEmail='two@local.test'))

    def test_no_subject(self):
        self.args['identities'].pop()
        self.assertRaisesRegex(Pending,'awaiting_unique_verified_workspace_identity',candidate,**self.args)

    def test_ambiguous_address(self):
        self.args['identities'].append(('third','two@workspace.test'))
        self.assertRaises(Pending,candidate,**self.args)

    def test_collision(self):
        self.args['identities'].append(('person2','third@workspace.test'))
        self.assertRaises(Pending,candidate,**self.args)

    def test_no_local_account(self):
        self.args['members'].pop()
        self.assertRaises(Pending,candidate,**self.args)

    def test_mismatch(self):
        self.args['current'][0]['userId']='u2'
        self.assertRaises(Pending,candidate,**self.args)

    def test_different_workspace(self):
        for entry in ['one@workspace.test','two@sub.workspace.test','two@workspace.test.invalid','two@local.test','@workspace.test','two@workspace.test\n','two@foo@workspace.test']:
            self.args['approved_email']=entry
            self.assertRaises(Pending,candidate,**self.args)

    def test_cannot_replace(self):
        self.args['alias']='one'
        self.assertRaises(Pending,candidate,**self.args)

    def test_existing_subject_changed(self):
        self.args['identities'][0]=('changed','one@workspace.test')
        self.assertRaises(Pending,candidate,**self.args)

    def test_cannot_reuse_existing_account(self):
        self.args['identities'][1]=('person1','two@workspace.test')
        self.assertRaises(Pending,candidate,**self.args)

if __name__ == '__main__':
    main()
