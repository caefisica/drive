# Browsing

What a visitor sees at each URL. The code path is in
[Architecture](architecture.md#viewing-a-path).

## URLs

A URL is the drive's [id](configuration.md#drive-id) followed by one name per
folder on the way down, such as `/0/docs/`. Each name is percent-encoded as one
path segment, so a slash inside a name stays inside it as `%2F`. A URL that ends
in `/` is a folder. Any other URL is a file. `/` shows the first drive's root
folder. `/api/search` is [search](#search).

`/id/<Drive file ID>` redirects to the file's current URL, so a link from
another site survives a rename or a move. It redirects to Google's page for the
file when the index lacks the file or a [locked folder](folder-passwords.md) the
visitor has not opened holds it.

`/s/<code>` is the short form of the same stable reference. The code is eight
random lowercase Crockford-base32 letters and digits, an alphabet without the
easily confused `i`, `l` and `o`. A typed code is read as Crockford base32: case
does not matter, `o` means `0`, and `i` or `l` means `1`. It names one file or
folder forever, while its destination is resolved when the link opens. A rename
or move therefore does not break it, and the redirect is a temporary 302 rather
than a permanent 301. The same locked-folder rule as `/id/` applies at open
time.

`/embed/<Drive file ID>` is a page for another site's `<iframe>`. It holds only
the player of a video or audio file, filling the frame, with the file's name as
a link to its page. `?autoplay=1` starts it when the browser allows. A file the
index cannot play there (missing, in a locked folder, or not video or audio)
redirects to Google's player, `drive.google.com/file/d/<id>/preview`.

## Sharing

Every file and folder page has a "Copiar enlace" button. For an indexed file or
folder its first press calls `POST /api/share` with JSON
`{"driveIdx": 0, "fileId": "…"}`; the answer's `code` completes the object's
`/s/<code>`, and the browser keeps that code in `localStorage` for later copies.
The same object keeps the same code. The root folder has no Drive object of its
own in the index, so its button copies the current URL instead.

`POST /api/share` answers 400 for a malformed body, 404 when the object is not
indexed or a locked folder hides it from the visitor, 429 after 30 share
requests from one IP in a minute, 201 when it creates the code, and 200 when the
object already had one.

Browse pages carry description and OpenGraph metadata with the file or folder
name, its drive and the canonical page URL. A locked page says only that it is
protected, so a social preview does not leak the folder's name.

## Listings

A folder page lists the folder's files from the [index](sync.md) in D1: folders
first, then by name, then the newest first. Names compare ignoring ASCII case,
and `10` sorts before `2`.

- A shortcut appears as its target.
- Trashed files do not appear.
- A file named `.password` does not appear, and no URL reaches it.
- The whole folder is listed, so a name shared by two files is always noticed.
- A change in Drive shows once [sync](sync.md#incremental-sync) has applied it.
- While a drive's first crawl is unfinished, its pages answer 503 with "not
  indexed yet".
- A folder of more than 50 items shows a filter box. It narrows the list in the
  browser by name, ignoring case and accents.
- Files show their size and date. Folders show neither, because Drive's date on
  a folder does not follow the files inside it.

### Duplicate names

Drive allows many files of one name in a folder. Each file needs its own URL, so
a file gets its Drive file ID as a suffix, `name (dupID: 1AbC)`, when:

- a sibling in the same folder has the same name, or
- its own name already looks like a suffixed one.

The plain name of such files is not a URL. It answers 404. A file whose name no
sibling shares keeps its plain name.

## Viewers

The viewer follows the file's MIME type.

| MIME type                                             | Viewer                                                                    |
| ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `video/*`, `audio/*`                                  | Player. The stream answers `Range` requests, so seeking works.            |
| `image/*`                                             | Image, fitted to the screen. A click shows it at full size.               |
| `application/pdf`                                     | PDF viewer at 768 px or wider with a mouse, else an "Abrir PDF" link.     |
| `text/markdown`, `text/x-markdown`                    | Rendered Markdown. Raw HTML inside it is escaped.                         |
| other `text/*`, `application/json`, `application/xml` | Highlighted code. The language comes from the file extension.             |
| Google Docs, Sheets, Slides                           | The PDF viewer on a PDF export, and a `.docx`, `.xlsx` or `.pptx` button. |
| Word, PowerPoint, Excel                               | Microsoft's Office viewer, up to 10 MB (5 MB for Excel), else a note.     |
| Google Drawings                                       | A `.svg` export button.                                                   |
| anything else                                         | The file name and a download button.                                      |

The player keeps each file's position in the browser's `localStorage` and starts
there on the next visit. A position within 10 seconds of either end is not kept.
It also keeps the chosen speed, from 0.75× to 2×, for every file.

The player's keys work while focus is inside it:

| Key         | Action                          |
| ----------- | ------------------------------- |
| Space, `k`  | Play or pause.                  |
| `m`         | Mute.                           |
| `f`         | Full screen (video).            |
| `p`         | Picture in picture (video).     |
| Left, Right | Back or forward 5 seconds.      |
| `j`, `l`    | Back or forward 10 seconds.     |
| `0` to `9`  | Jump to that tenth of the file. |

Under the viewer, "Anterior" and "Siguiente" open the previous and next file of
the same kind in the folder, in listing order, and the left and right arrow keys
do the same. A focused player or text field keeps its own arrow keys.

Drive exports files up to 10 MB. A larger file shows an error in the viewer, and
its export button fails the same way.

Stream and export links expire at the end of the next whole hour. See
[Folder passwords](folder-passwords.md#signed-links).

## Search

The search box in the page header opens `/search?q=<text>`, a page that lists
the results as links. `GET /api/search?q=<text>` returns the same results as
JSON, `{"hits": [{"id", "driveIdx", "name", "kind", "size", "url"}]}`. On a
drive's pages the header box searches that drive, and the results page offers to
search all drives.

- It matches file and folder names that contain the text, ignoring case and
  accents.
- The text needs at least three characters. A shorter one gets a message on the
  page and a 400 from the API.
- It searches the index in D1, so a file shows up after [sync](sync.md) has seen
  it.
- It returns at most 50 results. Names where more search words start a word come
  first, then shorter names, then the rest by name.
- `d=<id>` limits it to one drive. A `d` that names no configured drive answers
  400 from the API. The page searches every drive instead.
- A file named `.password` never appears.
- A result links to the file through every folder name on the way, by the same
  URL names the folders list, so only [duplicate names](#duplicate-names) carry
  a suffix.
- Locked folders hide their contents. See
  [Folder passwords](folder-passwords.md#search).
