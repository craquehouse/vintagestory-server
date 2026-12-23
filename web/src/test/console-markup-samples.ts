/**
 * Console and log lines with markup, for the tests of Story 35.3 and its E2E spec.
 *
 * All of them are real output of a Vintage Story 1.22.8 server, recorded on 2026-12-22 and
 * copied unchanged from its stdout and its log files. No mod was installed. The commands were
 * typed on the server's console, so the text inside ANNOUNCED and part of CONSOLE_CHAT is
 * ours and the tags around it are the game's. The chat came from a test client that joined as
 * "TestPlayer"; there was no other player, and no line holds an address or a server name.
 */

/** Two lines of `/help` on stdout. */
export const HELP_LIST: readonly string[] = [
  '<code>/announce <i>&lt;announcement message&gt;</i> <i>[range]</i> </code> :  Announce a server wide message in all groups. If range is set, then it will only send this message to players in this block range.',
  '<code>/we </code> :  Creative mode world editing tools.<br> If you want to enable the old commands you can do so with <a href="chattype:///worldconfigcreate bool legacywecommands true">/worldconfigcreate bool legacywecommands true</a>',
];

/** `/help announce` on stdout: tags open on one line and close on a later one. */
export const HELP_ANNOUNCE: readonly string[] = [
  '23.12.2026 04:29:46 [Server Notification] Handling Console Command /help announce',
  '23.12.2026 04:29:46 [Server Notification] ',
  'Announce a server wide message in all groups. If range is set, then it will only send this message to players in this block range.',
  '',
  'Usage: <code>',
  '/announce <i>&lt;announcement message&gt;</i> <i>[range]</i> </code><font scale="80%">',
  '<i>[range]</i> is an integer number',
  '</font>',
];

/** Lines of `/help tp` on stdout, with indentation. */
export const HELP_TP: readonly string[] = [
  "&nbsp;&nbsp;&nbsp;&nbsp;<code>~-5 ~0 ~4</code> means 5 blocks West and 4 blocks South from the caller's position",
  '<code>/tp Luke Hayden</code> - teleports Luke to Hayden, if both players are online',
];

/** `/whitelist` with no subcommand, on stdout: links that type a command in the game. */
export const SUBCOMMANDS: readonly string[] = [
  '23.12.2026 04:29:44 [Server Notification] Choose a subcommand: <a href="chattype:///whitelist add">add</a>, <a href="chattype:///whitelist remove">remove</a>, <a href="chattype:///whitelist on">on</a>, <a href="chattype:///whitelist off">off</a>',
];

/** Two `/announce` commands on stdout: the game logs each three times and nests its own tags. */
export const ANNOUNCED: readonly string[] = [
  '23.12.2026 04:29:51 [Server Notification] Handling Console Command /announce hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> x',
  '23.12.2026 04:29:51 [Server Event] Console Admin announced: hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> x.',
  '23.12.2026 04:29:51 [Server Notification] Message to all in group 0: <strong><font color="orange">hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> x</font></strong>',
  "23.12.2026 04:29:52 [Server Notification] Handling Console Command /announce it's <i>soon</i><br>second line &lt;ok&gt;",
  "23.12.2026 04:29:52 [Server Event] Console Admin announced: it's <i>soon</i><br>second line &lt;ok&gt;.",
  '23.12.2026 04:29:52 [Server Notification] Message to all in group 0: <strong><font color="orange">it\'s <i>soon</i><br>second line &lt;ok&gt;</font></strong>',
];

/** Text typed on the server console without a command, on stdout. */
export const CONSOLE_CHAT: readonly string[] = [
  '23.12.2026 04:29:53 [Server Notification] Message to all in group 0: <strong>Admin:</strong>hello from <strong>the console</strong>',
  '23.12.2026 04:29:53 [Server Chat] Admin: hello from <strong>the console</strong>',
];

/** What a player typed, on stdout: the game escapes every < and > of a chat message. */
export const PLAYER_CHAT: readonly string[] = [
  '23.12.2026 04:30:01 [Server Chat] 0 | TestPlayer: hello everyone',
  '23.12.2026 04:30:02 [Server Chat] 0 | TestPlayer: is &lt;strong&gt;this&lt;/strong&gt; bold? &lt;font color="red"&gt;red?&lt;/font&gt;',
  '23.12.2026 04:30:04 [Server Chat] 0 | TestPlayer: &lt;a href="https://example.com"&gt;click me&lt;/a&gt; 5 &gt; 3 & 2 &lt; 4',
  '23.12.2026 04:30:05 [Server Chat] 0 | TestPlayer: &lt;b&gt; already escaped &amp; {0}',
  '23.12.2026 04:30:07 [Server Chat] 0 | TestPlayer: [Error] not an error',
];

/** The same in `server-main.log` (the first two) and `server-chat.log`. */
export const LOG_FILE: readonly string[] = [
  '23.12.2026 04:29:51 [Notification] Message to all in group 0: <strong><font color="orange">hello <font color="#ff0000">red</font> <strong>bold</strong> <a href="https://example.com">link</a> x</font></strong>',
  '23.12.2026 04:29:44 [Notification] Choose a subcommand: <a href="chattype:///whitelist add">add</a>, <a href="chattype:///whitelist remove">remove</a>, <a href="chattype:///whitelist on">on</a>, <a href="chattype:///whitelist off">off</a>',
  '23.12.2026 04:29:53 [Chat] Admin: hello from <strong>the console</strong>',
  '23.12.2026 04:30:02 [Chat] 0 | TestPlayer: is &lt;strong&gt;this&lt;/strong&gt; bold? &lt;font color="red"&gt;red?&lt;/font&gt;',
];

/** Lines of an exception on stdout: angle brackets that are not markup. */
export const STACK_TRACE: readonly string[] = [
  '   at Vintagestory.Server.ServerMain.<>c__DisplayClass335_0.<<FinalizePlayerIdentification>b__0>d.MoveNext() in VintagestoryLib\\Server\\ServerMainNetworking.cs:line 463',
  '   at Vintagestory.API.Common.TyronThreadPool.<>c__DisplayClass12_0.<<QueueTask>b__0>d.MoveNext() in VintagestoryApi\\Common\\TyronThreadPool.cs:line 136',
];
