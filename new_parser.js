async function parseArchive(zip, prevFollowers, hintUser) {
  const files = Object.values(zip.files).filter(f => !f.dir && /\.json$/i.test(f.name) && !/__MACOSX/.test(f.name));
  if (!files.length) throw new Error('В архиве нет JSON-файлов. Запросите выгрузку в Instagram в формате JSON (не HTML) и загрузите ZIP целиком.');
  const rd = async f => fx(JSON.parse(await f.async('string')));
  const find = re => files.filter(f => re.test(f.name));
  const all = async re => { const r = []; for (const f of find(re)) { try { r.push(await rd(f)); } catch (_) {} } return r; };
  const list = d => Array.isArray(d) ? d : (d && typeof d === 'object' && Object.values(d).find(Array.isArray)) || [];
  const flat = async re => (await all(re)).flatMap(list);
  const uniq = a => [...new Set(a)];
  const now = Date.now();
  const smd = (i, re) => { const m = i.string_map_data || {}, k = Object.keys(m).find(k => re.test(k)); return k ? m[k] : null; };
  const ts = i => i.creation_timestamp || i.media?.[0]?.creation_timestamp || tsOf(i) || Object.values(i.string_map_data || {}).find(v => v && v.timestamp)?.timestamp || 0;
  const Y = {}, Yb = y => Y[y] ??= { likes: 0, comments: 0, posts: 0, stories: 0, followers: 0, sent: 0, received: 0, months: Array(12).fill(0), hours: Array(24).fill(0), likeOwners: [], cmOwners: [], words: [], emoji: [] };
  const yOf = t => t ? new Date(t * 1000).getFullYear() : 0;
  const okYear = y => y >= 2010 && y <= new Date().getFullYear() + 1;
  const wordsOf = t => (String(t || '').toLowerCase().match(/\p{L}{4,}/gu) || []).filter(w => !STOP.has(w));
  const emojiOf = t => String(t || '').match(/\p{Extended_Pictographic}/gu) || [];

  // --- подписчики / подписки ---
  const folRaw = (await flat(/followers_and_following\/followers_\d+\.json$/)).map(i => ({ u: uname(i), t: tsOf(i) })).filter(f => f.u);
  const seenF = new Set(), fol = folRaw.filter(f => !seenF.has(f.u) && seenF.add(f.u));
  const fing = uniq((await flat(/followers_and_following\/following\.json$/)).map(uname).filter(Boolean));
  const people = async re => (await flat(re)).map(i => ({ username: uname(i), date: dateStr(tsOf(i)) })).filter(b => b.username);
  const blockedUsers = await people(/blocked_profiles\.json$/);
  const pending = await people(/(pending_follow_requests|follow_requests_you've_received)\.json$/i);
  const closeFriends = (await people(/close_friends\.json$/)).map(x => x.username);

  const fset = new Set(fol.map(f => f.u)), gset = new Set(fing), prev = new Set(prevFollowers || []);
  const followMonths = {};
  fol.forEach(f => {
    if (!f.t) return;
    const k = new Date(f.t * 1000).toISOString().slice(0, 7); followMonths[k] = (followMonths[k] || 0) + 1;
    const y = yOf(f.t); if (okYear(y)) Yb(y).followers++;
  });
  const mutual = fing.filter(u => fset.has(u)).length;
  const notFollowingBack = fing.filter(u => !fset.has(u));
  const fans = [...fset].filter(u => !gset.has(u));
  const unfollowers = prev.size ? [...prev].filter(u => !fset.has(u)) : [];
  const newFollowers = prev.size ? [...fset].filter(u => !prev.has(u)) : [];
  const oldestFollowers = fol.filter(f => f.t).sort((a, b) => a.t - b.t).slice(0, 15).map(f => ({ username: f.u, date: dateStr(f.t) }));

  // --- профиль ---
  const pu = (await all(/personal_information\/personal_information\.json$/))[0]?.profile_user?.[0]?.string_map_data || {};
  const pval = re => { const k = Object.keys(pu).find(k => re.test(k)); return k ? (pu[k]?.value || '') : ''; };
  const self = nrm(pval(/^(username|имя пользователя)$/i) || hintUser);
  const selfName = pval(/^(name|имя)$/i);
  const bio = pval(/^(bio|биография|о себе)$/i);

  // --- ваша активность ---
  const likes = await flat(/likes\/liked_posts\.json$/);
  const comments = await flat(/comments\/(post_comments(_\d+)?|reels_comments)\.json$/);
  const storyLikes = await flat(/story_likes\.json$/);
  const viewed = await flat(/story_interactions\/stories_viewed\.json$/);
  const posts = (await flat(/media\/posts_\d+\.json$/));
  const stories = (await flat(/media\/stories\.json$/));
  const others = a => a.filter(u => u && u !== self);
  const cmRows = comments.map(c => ({ owner: nrm(smd(c, /^(media owner|владелец медиа|владелец)$/i)?.value), text: smd(c, /^(comment|комментарий)$/i)?.value || '', t: ts(c) }));
  const likeOwners = others(likes.map(ownerOf)), cmOwners = others(cmRows.map(c => c.owner)), slOwners = others(storyLikes.map(ownerOf)), viewOwners = others(viewed.map(ownerOf));
  const selfComments = cmRows.filter(c => c.owner && c.owner === self).length;
  const engaged = new Set([...likeOwners, ...cmOwners, ...slOwners, ...viewOwners]);

  const likeHours = Array(24).fill(0), likeWd = Array(7).fill(0);
  likes.forEach(i => {
    const t = ts(i); if (!t) return; const d = new Date(t * 1000), y = d.getFullYear();
    likeHours[d.getHours()]++; likeWd[(d.getDay() + 6) % 7]++;
    if (okYear(y)) { const o = Yb(y); o.likes++; o.months[d.getMonth()]++; o.hours[d.getHours()]++; const ow = ownerOf(i); if (ow && ow !== self) o.likeOwners.push(ow); }
  });
  cmRows.forEach(c => {
    if (!c.t) return; const y = yOf(c.t); if (!okYear(y)) return;
    const o = Yb(y); o.comments++; if (c.owner && c.owner !== self) o.cmOwners.push(c.owner);
    o.words.push(...wordsOf(c.text)); o.emoji.push(...emojiOf(c.text));
  });
  const postTs = posts.map(ts).filter(Boolean), storyTs = stories.map(ts).filter(Boolean);
  postTs.forEach(t => { const y = yOf(t); if (okYear(y)) Yb(y).posts++; });
  storyTs.forEach(t => { const y = yOf(t); if (okYear(y)) Yb(y).stories++; });
  const lastPostDays = postTs.length ? Math.floor((now / 1000 - Math.max(...postTs)) / 86400) : 999;
  const stories30d = storyTs.filter(t => now / 1000 - t < 30 * 86400).length;
  const myTags = topN(posts.flatMap(p => hashOf(p.title || p.media?.[0]?.title)).filter(t => !GENERIC.has(t)), 12);
  const tags = topN(likes.flatMap(tagsOf).map(t => String(t).replace(/^#/, '').toLowerCase()).filter(t => t && !GENERIC.has(t)), 12);

  // --- Direct ---
  const threads = {};
  for (const f of files) {
    const m = f.name.match(/messages\/(inbox|message_requests|filtered_threads)\/([^/]+)\/message_\d+\.json$/);
    if (!m) continue;
    let d; try { d = await rd(f); } catch (_) { continue; }
    const t = threads[m[1] + '/' + m[2]] ??= { kind: m[1], title: d.title, group: (d.participants || []).length > 2, parts: (d.participants || []).map(p => p.name), msgs: [] };
    t.msgs.push(...(d.messages || []));
  }
  const inbox = Object.values(threads).filter(t => t.kind === 'inbox');
  const cnt = {}; inbox.forEach(t => t.parts.forEach(p => { cnt[p] = (cnt[p] || 0) + 1; }));
  const topPart = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const meName = cnt[selfName] ? selfName : topPart;
  const dm = { sent: 0, received: 0, voice: 0, media: 0, requests: Object.values(threads).filter(t => t.kind !== 'inbox').length, hoursIn: Array(24).fill(0), hoursOut: Array(24).fill(0), wdIn: Array(7).fill(0), top: [], waiting: [], cold: [], words: [], emoji: [] };
  const myWords = [], myEmoji = [], chats = [];
  for (const t of inbox) {
    let mine = 0, theirs = 0, last = null;
    for (const m of t.msgs) {
      const ms = m.timestamp_ms || 0, d = new Date(ms), isMe = m.sender_name === meName, y = d.getFullYear();
      if (ms && (!last || ms > last.ms)) last = { ms, isMe };
      if (m.audio_files?.length) dm.voice++;
      if (m.photos?.length || m.videos?.length) dm.media++;
      if (isMe) {
        mine++; if (ms) dm.hoursOut[d.getHours()]++;
        if (typeof m.content === 'string') { const w = wordsOf(m.content), e = emojiOf(m.content); myWords.push(...w); myEmoji.push(...e); if (ms && okYear(y)) { Yb(y).words.push(...w); Yb(y).emoji.push(...e); } }
        if (ms && okYear(y)) Yb(y).sent++;
      } else {
        theirs++; if (ms) { dm.hoursIn[d.getHours()]++; dm.wdIn[(d.getDay() + 6) % 7]++; }
        if (ms && okYear(y)) Yb(y).received++;
      }
    }
    chats.push({ chatWith: t.title || 'Диалог', group: t.group, total: mine + theirs, mine, theirs, days: last ? Math.max(0, Math.floor((now - last.ms) / 864e5)) : 0, lastMine: !!last?.isMe });
    dm.sent += mine; dm.received += theirs;
  }
  dm.top = [...chats].sort((a, b) => b.total - a.total).slice(0, 15);
  dm.waiting = chats.filter(c => !c.group && !c.lastMine && c.days <= 60 && c.total >= 3).sort((a, b) => a.days - b.days).slice(0, 15);
  dm.cold = chats.filter(c => !c.group && c.days > 60 && c.total >= 20).sort((a, b) => b.total - a.total).slice(0, 15);
  dm.words = topN(myWords, 15); dm.emoji = topN(myEmoji, 12);

  // --- Insights (по возможности: зависит от того, что включено в выгрузку) ---
  const insights = { real: 0, range: '—', gained: 0, lost: 0 };
  for (const f of find(/insights/i)) {
    try {
      const d = await rd(f);
      for (const it of list(d)) {
        const v = smd(it, /^(followers?|подписчики|количество подписчиков)$/i)?.value;
        if (v != null && !isNaN(+v)) insights.real = Math.max(insights.real, +v);
      }
    } catch (_) {}
  }

  const cleanupAll = notFollowingBack.filter(u => !engaged.has(u));
  const wrapped = {};
  Object.keys(Y).forEach(y => {
    const o = Y[y]; if (!(o.likes + o.comments + o.posts + o.stories + o.followers + o.sent)) return;
    wrapped[y] = { likes: o.likes, comments: o.comments, posts: o.posts, stories: o.stories, followers: o.followers, sent: o.sent, received: o.received, months: o.months, hours: o.hours, topLiked: topN(o.likeOwners, 5), topCommented: topN(o.cmOwners, 5), words: topN(o.words, 12), emoji: topN(o.emoji, 10) };
  });
  const fl = u => [u, 0, gset.has(u)];
  const withF = a => a.map(([u, n]) => [u, n, gset.has(u)]);

  return {
    v: 2,
    counts: { followers: fol.length, following: fing.length, mutual, messages: dm.sent + dm.received, posts: posts.length, stories: stories.length, likes: likes.length, comments: comments.length },
    profile: { bio },
    activity: { lastPostDays, stories30d },
    insights, followMonths, selfComments,
    notFollowingBack, fans, newFollowers, unfollowers, oldestFollowers,
    blockedUsers, pending, closeFriends,
    silentFollowers: [...fset].filter(u => !engaged.has(u)).slice(0, 500),
    cleanup: cleanupAll.slice(0, 100), cleanupTotal: cleanupAll.length,
    topLiked: withF(topN(likeOwners, 10)), topCommented: withF(topN(cmOwners, 10)), topStories: withF(topN(slOwners, 10)), topViewed: withF(topN(viewOwners, 10)),
    likeHours, likeWd, tags, myTags, dm, wrapped,
    _followers: [...fset]
  };
}
