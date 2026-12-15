const test = require('node:test');
const assert = require('node:assert');
const { findSongAlbum, parseAlbumPage, parseArtistPage } = require('../ytm-artist');

const run = (text, browseId) => (browseId ? { text, navigationEndpoint: { browseEndpoint: { browseId } } } : { text });
const row = (videoId, title, artistRuns = [], albumRuns = []) => ({
  musicResponsiveListItemRenderer: {
    playlistItemData: { videoId },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(title)] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [...artistRuns, ...albumRuns] } } },
    ],
    fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [run('2:41')] } } }],
  },
});

test('findSongAlbum: the queue row of the video, else a search row with the same title', () => {
  const next = { contents: { x: [{ playlistPanelVideoRenderer: { videoId: 'aaaaaaaaaaa', longBylineText: { runs: [run('SPG', 'UC' + 'a'.repeat(22)), run(' • '), run('Dark Angels', 'MPREb_dark')] } } }] } };
  assert.strictEqual(findSongAlbum(next, 'aaaaaaaaaaa', 'Mob'), 'MPREb_dark');
  const search = { contents: { s: [row('bbbbbbbbbbb', 'Other'), row('ccccccccccc', 'Mob', [run('SPG', 'UC' + 'a'.repeat(22))], [run(' • '), run('Dark Angels', 'MPREb_dark2')])] } };
  assert.strictEqual(findSongAlbum(search, 'zzzzzzzzzzz', 'Mob'), 'MPREb_dark2');
  assert.strictEqual(findSongAlbum(search, 'zzzzzzzzzzz', 'Nope'), '');
  // Dig: a row whose title starts the same ("On Sight (Explicit)") and that has an album
  const near = { contents: { s: [row('fffffffffff', 'On Sight (Explicit)', [run('Kanye West', 'UC' + 'k'.repeat(22))], [run(' • '), run('Yeezus', 'MPREb_yeezus')])] } };
  assert.strictEqual(findSongAlbum(near, 'zzzzzzzzzzz', 'On Sight'), 'MPREb_yeezus');
});

test('parseAlbumPage: header and songs, the album artist for rows that name none', () => {
  const json = {
    contents: {
      twoColumnBrowseResultsRenderer: {
        tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [{ musicResponsiveHeaderRenderer: {
          title: { runs: [run('Dark Angels')] },
          straplineTextOne: { runs: [run('SpaceGhostPurrp', 'UC' + 'b'.repeat(22))] },
          subtitle: { runs: [run('Mixtape'), run(' • '), run('2012')] },
          thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://x/a=w60-h60' }, { url: 'https://x/a=w226-h226' }] } } },
        } }] } } } }],
        secondaryContents: { sectionListRenderer: { contents: [{ musicShelfRenderer: { contents: [row('ddddddddddd', 'Mob'), row('eeeeeeeeeee', 'Intro')] } }] } },
      },
    },
  };
  const a = parseAlbumPage(json, 'MPREb_dark');
  assert.strictEqual(a.album.title, 'Dark Angels');
  assert.strictEqual(a.album.artist, 'SpaceGhostPurrp');
  assert.strictEqual(a.album.year, '2012');
  assert.strictEqual(a.album.cover, 'https://x/a=w544-h544');
  assert.deepStrictEqual(a.tracks.map((t) => [t.id, t.title, t.artist, t.no, t.album, t.duration]), [
    ['ddddddddddd', 'Mob', 'SpaceGhostPurrp', 1, 'Dark Angels', 161],
    ['eeeeeeeeeee', 'Intro', 'SpaceGhostPurrp', 2, 'Dark Angels', 161],
  ]);
  assert.strictEqual(parseAlbumPage({ contents: {} }, 'x'), null);
});

test('parseArtistPage keeps the albums it lists, to open', () => {
  const json = {
    header: { musicImmersiveHeaderRenderer: { title: { runs: [run('SpaceGhostPurrp')] } } },
    contents: { c: [{ musicTwoRowItemRenderer: {
      title: { runs: [run('Dark Angels')] }, subtitle: { runs: [run('Album'), run(' • '), run('2012')] },
      navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_dark' } },
      thumbnailRenderer: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://x/c=w226-h226' }] } } },
    } }] },
  };
  const p = parseArtistPage(json, 'UC' + 'b'.repeat(22));
  assert.deepStrictEqual(p.releases, ['Dark Angels']);
  assert.deepStrictEqual(p.albums, [{ id: 'MPREb_dark', title: 'Dark Angels', artist: 'SpaceGhostPurrp', year: '2012', cover: 'https://x/c=w544-h544', source: 'ytm' }]);
});

test('Dig: parseAlbumResults reads the Albums search rows', () => {
  const { parseAlbumResults } = require('../ytm-artist');
  const albumRow = (id, title, runs) => ({ musicResponsiveListItemRenderer: {
    navigationEndpoint: { browseEndpoint: { browseId: id } },
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://x/c=w60-h60-l90-rj' }, { url: 'https://x/c=w120-h120-l90-rj' }] } } },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [run(title)] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs } } },
    ],
  } });
  const json = { contents: { s: [
    albumRow('MPREb_yeezus', 'Yeezus', [run('Album'), run(' • '), run('Kanye West', 'UC' + 'k'.repeat(22)), run(' • '), run('2013')]),
    albumRow('MPREb_ep', 'Some EP', [run('EP'), run(' • '), run('Someone'), run(' • '), run('2020')]),
    albumRow('UCnotanalbum', 'Kanye West', [run('Artist')]),
  ] } };
  assert.deepStrictEqual(parseAlbumResults(json), [
    { id: 'MPREb_yeezus', title: 'Yeezus', artist: 'Kanye West', year: '2013', cover: 'https://x/c=w544-h544', type: 'Album', source: 'ytm' },
    { id: 'MPREb_ep', title: 'Some EP', artist: 'Someone', year: '2020', cover: 'https://x/c=w544-h544', type: 'EP', source: 'ytm' },
  ]);
});
