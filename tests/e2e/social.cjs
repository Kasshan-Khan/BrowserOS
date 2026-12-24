// Checks of deleting messages, leaving groups, AirDrop and ending friendships.
// Called by run.cjs with its users and helpers; alice and bob are friends.
'use strict';

module.exports = async ({ RUN_ID, alice, bob, carol, prisma, api, connect, got, check, sleep }) => {
  const until = async (test, ms = 6000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await test()) return true;
    return false;
  };
  const say = async (from, to, content) => (await api(from, 'POST', '/api/social/messages', { ...to, content })).json.message;
  const [sa, sb, sb2, sc] = await Promise.all([alice, bob, bob, carol].map((u) => connect(u)));

  console.log('\nDeleting messages');
  const message = await say(alice, { receiverId: bob.id }, 'a mistake');
  check('only the sender can delete a message', (await api(bob, 'DELETE', `/api/social/messages?id=${message.id}`)).status === 404 && (await api(null, 'DELETE', `/api/social/messages?id=${message.id}`)).status === 401);
  check('it is deleted for everyone', (await api(alice, 'DELETE', `/api/social/messages?id=${message.id}`)).status === 200
    && !(await api(bob, 'GET', `/api/social/messages?friendId=${alice.id}`)).json.messages.some((m) => m.id === message.id));
  check('who see it disappear', await until(() => got(sb, 'messenger:message_deleted', (d) => d.id === message.id).length === 1));
  check('and only once', (await api(alice, 'DELETE', `/api/social/messages?id=${message.id}`)).status === 404);

  const file = (await api(alice, 'POST', '/api/fs', { name: `sent-${RUN_ID}.txt`, type: 'FILE', content: 'secret' })).json.data.node;
  await api(alice, 'POST', `/api/fs/${file.id}/permissions`, { userId: bob.id, level: 'VIEWER' });
  const withFile = (await api(alice, 'POST', '/api/social/messages', { receiverId: bob.id, content: 'a file', attachmentId: file.id, attachmentName: file.name })).json.message;
  const couldRead = (await api(bob, 'GET', `/api/fs/${file.id}`)).status;
  await api(alice, 'DELETE', `/api/social/messages?id=${withFile.id}`);
  check('its file can no longer be opened by the others, only by the sender', couldRead === 200 && (await api(bob, 'GET', `/api/fs/${file.id}`)).status === 403 && (await api(alice, 'GET', `/api/fs/${file.id}`)).status === 200);

  console.log('\nLeaving groups');
  const group = (await api(alice, 'POST', '/api/social/groups', { name: `Trip ${RUN_ID}`, memberIds: [bob.id] })).json.group;
  await say(alice, { groupId: group.id }, 'hello');
  const change = (user, action, memberId) => api(user, 'PATCH', '/api/social/groups', { groupId: group.id, action, memberId });
  check('a member can leave', (await change(bob, 'LEAVE')).status === 200 && (await api(bob, 'GET', `/api/social/messages?groupId=${group.id}`)).status === 403);
  check('and be added again by the owner', (await change(bob, 'ADD_MEMBER', bob.id)).status === 403 && (await change(alice, 'ADD_MEMBER', bob.id)).status === 200);
  check('the owner deletes the group with its messages', (await change(alice, 'LEAVE')).status === 200 && (await prisma.message.count({ where: { groupId: group.id } })) === 0 && await until(() => got(sb, 'group:member_left', (d) => d.groupId === group.id && d.disbanded).length === 1));

  console.log('\nAirDrop');
  const offer = async (from, to, id) => (await api(from, 'POST', '/api/social/airdrop', { receiverId: to.id, fileNodeId: id }));
  const answer = (user, transferId, action) => api(user, 'PATCH', '/api/social/airdrop', { transferId, action });
  check('strangers cannot send files', (await offer(carol, alice, file.id)).status === 403);
  check('nor can files of others be sent', (await offer(bob, alice, file.id)).status === 404);
  const first = (await offer(alice, bob, file.id)).json.transfer;
  check('the receiver hears of it, now or later', await until(() => got(sb, 'airdrop:request', (d) => d.transfer.id === first.id).length === 1)
    && (await api(bob, 'GET', '/api/social/waiting')).json.data.waiting.some((p) => p.id === alice.id && p.files === 1));
  check('nobody else can accept it', (await answer(carol, first.id, 'ACCEPT')).status === 404 && (await answer(alice, first.id, 'ACCEPT')).status === 404);
  const twice = await Promise.all([answer(bob, first.id, 'ACCEPT'), answer(bob, first.id, 'ACCEPT')]);
  check('accepting twice copies it once', twice.map((r) => r.status).sort().join() === '200,400', twice.map((r) => r.status).join());
  const kept = twice.find((r) => r.status === 200).json.node;
  const copy = await prisma.fsNode.findUnique({ where: { id: kept.id }, include: { permissions: true, parent: true } });
  check('the copy is in the home folder and belongs to the receiver', copy.ownerId === bob.id && copy.parent?.name === 'home' && copy.content === 'secret' && copy.permissions.some((p) => p.userId === bob.id && p.level === 'OWNER'), kept.path);
  const second = (await offer(alice, bob, file.id)).json.transfer;
  const again = await answer(bob, second.id, 'ACCEPT');
  check('the same name twice gets a number', again.status === 200 && again.json.node.name !== kept.name && again.json.node.path.startsWith('/home/'), again.text);
  const third = (await offer(alice, bob, file.id)).json.transfer;
  await api(alice, 'DELETE', `/api/fs/${file.id}`);
  const gone = await answer(bob, third.id, 'ACCEPT');
  check('a file that was deleted says so, and can still be declined', gone.status === 404 && /deleted/.test(gone.json.error) && (await answer(bob, third.id, 'REJECT')).status === 200, gone.text);

  console.log('\nCalls and friends');
  const rings = (socket, from) => until(() => got(socket, 'call:initiate', (d) => d.fromUserId === from.id).length > 0, 1500);
  sa.emit('call:initiate', { targetUserId: bob.id, callType: 'audio' });
  check('every device of a friend rings', (await rings(sb, alice)) && (await rings(sb2, alice)));
  sb.emit('call:reject', { targetUserId: alice.id });
  check('and stops when one of them answers', await until(() => got(sb2, 'call:handled', (d) => d.fromUserId === alice.id).length === 1) && got(sb, 'call:handled').length === 0 && got(sa, 'call:reject').length === 1);

  sc.emit('call:initiate', { targetUserId: bob.id, callType: 'audio' });
  const stranger = await rings(sb, carol); // remembered for a minute that they are strangers
  const asked = (await api(carol, 'POST', '/api/social/friends', { username: bob.name })).json.friendship;
  check('nobody else can end a friendship or request', (await api(alice, 'DELETE', `/api/social/friends?id=${asked.id}`)).status === 404 && (await api(null, 'DELETE', `/api/social/friends?id=${asked.id}`)).status === 401);
  check('a request can be taken back', (await api(carol, 'DELETE', `/api/social/friends?id=${asked.id}`)).status === 200 && (await prisma.friendship.count({ where: { id: asked.id } })) === 0
    && await until(() => got(sb, 'messenger:friend_removed', (d) => d.friendshipId === asked.id).length === 1));
  const friendship = (await api(carol, 'POST', '/api/social/friends', { username: bob.name })).json.friendship;
  await api(bob, 'PATCH', '/api/social/friends', { friendshipId: friendship.id, action: 'ACCEPT' });
  sc.emit('call:initiate', { targetUserId: bob.id, callType: 'audio' });
  check('a new friend can call at once', !stranger && (await rings(sb, carol)));
  await say(carol, { receiverId: bob.id }, 'hi bob');
  check('either of them can end it', (await api(bob, 'DELETE', `/api/social/friends?id=${friendship.id}`)).status === 200
    && (await api(carol, 'POST', '/api/social/messages', { receiverId: bob.id, content: 'still there?' })).status === 403);
  const before = got(sb, 'call:initiate').length;
  sc.emit('call:initiate', { targetUserId: bob.id, callType: 'audio' });
  await sleep(600);
  check('and calls stop at once', got(sb, 'call:initiate').length === before);
  for (const socket of [sa, sb, sb2, sc]) socket.disconnect();
};
