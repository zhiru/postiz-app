'use strict';
const assert = require('node:assert/strict');
const { bytes, server } = require('./studio-outlet.cjs');

const numeric = (v) => typeof v === 'string' && /^[1-9][0-9]{0,29}$/.test(v);
function insights(data) {
  const points = [];
  assert(Array.isArray(data));
  for (const metric of data) {
    for (const item of metric.values || []) {
      if (typeof item.value !== 'number') continue;
      points.push({
        label: metric.name,
        value: item.value,
        date: new Date(item.end_time || Date.now()).toISOString().slice(0, 10),
      });
    }
  }
  return points;
}

function social(accounts, graph, call = fetch, maintenance = false) {
  return server(async (action, data, credential) => {
    assert(!credential);
    const matches = accounts.filter(
      (a) =>
        a.provider === 'instagram' &&
        a.org === data.organizationId &&
        a.profile === data.profileId &&
        a.channel === data.integrationId,
    );
    assert(
      matches.length === 1 &&
        data.organizationId &&
        data.profileId &&
        data.integrationId,
    );
    const [a] = matches;
    assert(numeric(a.subject));
    const ask = async (path, method = 'GET') => {
      const reply = await call(graph + path, {
        method,
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
        headers: { authorization: 'Bearer ' + a.token },
      });
      if (!reply.ok) {
        await reply.body?.cancel();
        throw Error('Unavailable');
      }
      const result = JSON.parse(
        (await bytes(reply.body, 2 * 1024 * 1024)).toString(),
      );
      assert(result && !result.error);
      return result;
    };
    // A separate local socket for a one-shot maintenance process. Never expose
    // replies, deletion or arbitrary URLs on this socket, even in live mode.
    if (maintenance) {
      assert(a.subject === data.account);
      assert(['recentMedia', 'recentComments', 'accountInsights', 'mediaInsights'].includes(action));
      if (action === 'recentMedia' || action === 'recentComments') {
        const comments = action === 'recentComments';
        const { after, mediaId } = data;
        assert(after === undefined || (typeof after === 'string' && after.length > 0 && after.length <= 2048));
        if (comments) {
          assert(numeric(mediaId));
          const media = await ask(mediaId + '?fields=id,owner');
          assert(media.id === mediaId && String(media.owner?.id ?? media.owner) === a.subject);
        }
        const fields = (comments ? 'id,text,username,timestamp,parent_id'
          : 'id,caption,permalink,media_type,media_product_type,timestamp').split(',');
        const params = new URLSearchParams({
          fields:fields.join(','), limit:'50', ...(after && {after}),
        });
        const prefix = comments ? mediaId + '/comments' : a.subject + '/media';
        const page = await ask(prefix + '?' + params);
        assert(Array.isArray(page.data) && page.data.length <= 50);
        const next = page.paging?.next ? page.paging.cursors?.after : null;
        assert(next === null || (typeof next === 'string' && next.length > 0 && next.length <= 2048));
        // Drop the provider's credential-bearing URL and any extra fields.
        return { items:page.data.map(row => Object.fromEntries(
          fields.map(k => [k,row[k]]))), next };
      }
    }
    if (action === 'audioSearch') {
      assert(
        ['original_sound', 'music'].includes(data.type) &&
          typeof data.q === 'string' &&
          data.q.length <= 160,
      );
      const params = new URLSearchParams({
        audio_type: data.type,
        user_id: a.subject,
      });
      if (data.q) params.set('search_query', data.q);
      const { audio } = await ask('ig_audio?' + params);
      // Metadata only. Never expose download URLs, credentials or audio.
      return (audio || [])
        .slice(0, 100)
        .filter((m) => numeric(String(m.audio_id)))
        .map((m) => ({
          id: String(m.audio_id),
          title: m.title || '',
          artist: m.display_artist || m.ig_username || '',
          duration: Number(m.duration_in_ms) || 0,
        }));
    }
    if (action === 'accountInsights') {
      assert(Number.isInteger(data.days) && data.days >= 1 && data.days <= 90);
      const points = [];
      const now = Math.floor(Date.now() / 1000);
      for (let offset = 0; offset < data.days; offset += 30) {
        const until = now - offset * 86400,
          since = now - Math.min(data.days, offset + 30) * 86400;
        const params = new URLSearchParams({
          metric: 'reach,follower_count',
          period: 'day',
          since: String(since),
          until: String(until),
        });
        const result = await ask(a.subject + '/insights?' + params);
        points.push(...insights(result.data));
      }
      return points;
    }
    const id = data.mediaId;
    assert(numeric(id) && ['mediaInsights', 'deleteMedia'].includes(action));
    if (action === 'deleteMedia')
      assert(process.env.MALI_MCP_REMOTE_DELETE === 'true');
    const media = await ask(id + '?fields=id,owner,media_product_type');
    assert(
      media.id === id && String(media.owner?.id ?? media.owner) === a.subject,
    );
    if (action === 'mediaInsights') {
      const metrics =
        media.media_product_type === 'STORY'
          ? 'reach,views,replies'
          : 'reach,views,likes,comments,saved,shares';
      return insights((await ask(id + '/insights?metric=' + metrics)).data);
    }
    assert(['FEED', 'REELS', 'STORY'].includes(media.media_product_type));
    const permissions = await ask('me/permissions');
    assert(
      permissions.data?.some(
        (p) =>
          p.permission === 'instagram_manage_contents' &&
          p.status === 'granted',
      ),
    );
    // No retries. An inconclusive response leaves the local claim pending.
    const response = await ask(id, 'DELETE');
    assert(response.success === true && String(response.deleted_id) === id);
    return { deletedId: id };
  });
}
module.exports = { social };
