using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The limits (contract §9.1, §9.3): the length of both texts, the open requests of a
    /// user in both stages, the drafts for unsaved records and the amount of a day.
    /// </summary>
    public sealed class TextLimitTests
    {
        /// <summary>`lines` lines of `width` characters, each ended the way the platform ends lines.</summary>
        private static string Lines(int lines, int width, string end)
        {
            var text = new StringBuilder();
            for (int index = 0; index < lines; index++)
            {
                text.Append('x', width).Append(end);
            }

            return text.ToString();
        }

        // ---- length ------------------------------------------------------------------------

        [Fact]
        public void the_length_of_the_markdown_is_counted_after_the_line_ends_are_made_alike()
        {
            // The case of the plain text core: 10,994 characters as the platform stores
            // them, 9,995 once every line end is one character.
            string raw = Lines(999, 9, "\r\n") + "xxxxx";
            Assert.Equal(10994, raw.Length);
            Assert.Equal(9995, PlainText.Length(raw));

            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.SaveDraft(raw, TextWorld.Plain)).AssertDone();
            Assert.Equal(raw, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // Exactly at the limit, with either kind of line end.
            string atLimit = Lines(1000, 9, "\r\n");
            Assert.Equal(TextLimits.MarkdownMaxLength, PlainText.Length(atLimit));
            world.Send(TextWorld.Caller, world.SaveDraft(atLimit, TextWorld.Plain, 2)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft(Lines(1000, 9, "\r"), TextWorld.Plain, 3)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft(new string('x', TextLimits.MarkdownMaxLength), TextWorld.Plain, 4)).AssertDone();

            // One above, counted the same way.
            string before = world.ServiceRows();
            string above = atLimit + "x";
            Assert.Equal(11001, above.Length);
            world.Send(TextWorld.Caller, world.SaveDraft(above, TextWorld.Plain, 5)).AssertRejected(TextErrors.MarkdownTooLong);
            world.Send(TextWorld.Caller, world.SaveDraft(new string('x', TextLimits.MarkdownMaxLength + 1), TextWorld.Plain, 6))
                .AssertRejected(TextErrors.MarkdownTooLong);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void the_length_of_the_plain_text_in_the_host_column_is_counted_the_same_way()
        {
            string raw = Lines(999, 9, "\r\n") + "xxxxx";
            string normalised = raw.Replace("\r\n", "\n");

            // 9,995 after the line ends: there is Markdown for it.
            var world = new TextWorld();
            world.Record.Text[TextWorld.Field] = raw;
            world.Draft(TextWorld.Caller, normalised, normalised);
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("current", read.Result["state"].AsString());
            Assert.Equal(PlainText.Hash(normalised), read.Result["storedHash"].AsString());

            // Exactly 10,000.
            var atLimit = new TextWorld();
            atLimit.Record.Text[TextWorld.Field] = Lines(1000, 9, "\r\n");
            Assert.Equal("none", atLimit.Send(TextWorld.Caller, atLimit.RecordRequest(RequestKinds.FieldRead)).Result["state"].AsString());

            // 10,001: no Markdown for this text, on no way.
            var above = new TextWorld();
            above.Record.Text[TextWorld.Field] = Lines(1000, 9, "\r\n") + "x";
            above.FieldState("Fassung", Lines(1000, 9, "\n") + "x", 2);
            TextAnswer oversize = above.Send(TextWorld.Caller, above.RecordRequest(RequestKinds.FieldRead));
            oversize.AssertDone();
            Assert.Equal("oversize", oversize.Result["state"].AsString());
            Assert.Single(oversize.Result.Members);
            Assert.Null(oversize.Row[TextColumns.Markdown]);

            // A version with Markdown for a text above the limit is treated as stale, even if it fits.
            Assert.Equal(above.Now, above.FieldStateRow().Values.Time(TextColumns.StaleSince));
            above.Draft(TextWorld.Caller, "x", Lines(1000, 9, "\n") + "x");
            above.Send(TextWorld.Caller, above.Commit()).AssertRejected(TextErrors.MarkdownTooLong);

            // Saving a draft for such a text still works: the plain text may get shorter.
            above.Send(TextWorld.Caller, above.SaveDraft("kurz", "kurz", 2)).AssertDone();
        }

        // ---- LIMIT_REQUESTS ----------------------------------------------------------------

        [Fact]
        public void the_guard_refuses_the_request_above_fifty_open_ones()
        {
            var world = new TextWorld();
            Assert.Equal(50, TextLimits.OpenRequestsPerUser);
            for (int index = 0; index < TextLimits.OpenRequestsPerUser - 1; index++)
            {
                world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
            }

            // What does not count: dead rows, rows without an expiry, rows of others, rows of another kind.
            world.OldRequest(TextWorld.Caller, world.Now);
            world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(-1));
            world.OldRequest(TextWorld.Caller, null);
            for (int index = 0; index < 5; index++)
            {
                world.OldRequest(TextWorld.Other, world.Now.AddMinutes(5));
            }

            world.Draft(TextWorld.Other, "a", "a", owner: TextWorld.Caller);

            // The fiftieth is taken.
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();

            // The next is refused, as an exception and without a row.
            string before = world.Platform.Fingerprint();
            FakeRequestError error = world.Refused(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal(TextErrors.LimitRequests, error.PluginCode);
            Assert.Equal(TextProtocolException.Describe(TextErrors.LimitRequests), error.PluginDetail);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Contains("rows.query by owner kind=request notExpired top=50", world.Platform.LastCalls);

            // It was the guard: nothing of stage 20 ran.
            Assert.Equal(1, world.Platform.LastCalls.Count - CountOf(world.Platform.LastCalls, "metadata.keyindex"));

            // Others are not affected, and neither is the caller once a row has died.
            world.Send(TextWorld.Other, world.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.HostNotReadable);
            world.Platform.Advance(TimeSpan.FromMinutes(5));
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
        }

        [Fact]
        public void processing_counts_again_and_sees_the_rows_of_its_own_call()
        {
            var world = new TextWorld();
            for (int index = 0; index < TextLimits.OpenRequestsPerUser - 2; index++)
            {
                world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
            }

            // Three rows in one call. The guard sees 48 open rows for each of them and lets
            // all three pass; processing sees the rows the call has inserted already.
            var rows = new List<RowValues>
            {
                world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":7}}"),
                world.SaveDraft(TextWorld.Markdown, TextWorld.Plain),
                world.RecordRequest(RequestKinds.FieldRead),
            };
            world.Platform.User(TextWorld.Caller).Privileges.Add(FakePlatform.WritePrivilege);
            string before = world.Platform.Fingerprint();

            FakeRequestError error = Assert.Throws<FakeRequestError>(() => world.Platform.CreateMany(TextWorld.Caller, rows));
            Assert.Equal(TextErrors.LimitRequests, error.PluginCode);

            // The rejection takes back all of them, and what the first two had written.
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Null(world.DraftRow(TextWorld.Caller));
            Assert.Null(world.UsageRow(TextWorld.Caller));
            Assert.Equal(1, world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Values.Number(TextColumns.Version));

            // The step that refused was the processing step of the third row.
            string last = world.Platform.Trace[world.Platform.Trace.Count - 1];
            Assert.Contains("step=" + StepSpecs.Processing, last);
            Assert.Contains("code=" + TextErrors.LimitRequests, last);

            // Two rows in one call fit, and both are worked on.
            IReadOnlyList<Guid> ids = world.Platform.CreateMany(TextWorld.Caller, new List<RowValues> { rows[1], rows[2] });
            Assert.Equal(2, ids.Count);
            Assert.Equal(RequestStatuses.Done, world.Platform.Row(ids[0]).Values.Number(TextColumns.RequestStatus));
            Assert.Equal(RequestStatuses.Done, world.Platform.Row(ids[1]).Values.Number(TextColumns.RequestStatus));
            Assert.Equal((TextWorld.Markdown.Length + 16) * 2, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));

            // The second row saw what the first had written in the same transaction: the
            // read found the draft that fits the plain text and caught up on its adoption.
            Assert.Null(world.DraftRow(TextWorld.Caller));
            Assert.Equal(TextWorld.Markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));
        }

        // ---- LIMIT_DRAFTS ------------------------------------------------------------------

        private static string UnboundId(int index)
        {
            return "d0000000-0000-4000-8000-" + index.ToString("x12", CultureInfo.InvariantCulture);
        }

        [Fact]
        public void a_user_has_twenty_drafts_for_unsaved_records_at_most()
        {
            var world = new TextWorld();
            Assert.Equal(20, TextLimits.UnboundDraftsPerUser);
            for (int index = 0; index < TextLimits.UnboundDraftsPerUser - 1; index++)
            {
                world.UnboundDraft(TextWorld.Caller, "a", "a", UnboundId(index));
            }

            // What does not count: dead ones, planted ones, those of others, drafts at records.
            world.UnboundDraft(TextWorld.Caller, "a", "a", UnboundId(100), savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.UnboundDraft(TextWorld.Caller, "a", "a", UnboundId(101), owner: TextWorld.Caller);
            world.UnboundDraft(TextWorld.Other, "a", "a", UnboundId(102));
            world.Draft(TextWorld.Caller, "a", "a");

            // The twentieth is taken.
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("b", "b")).AssertDone();
            Assert.Contains(
                "rows.query by key range dn|" + TextWorld.Id(TextWorld.Caller) + "|% genuine notExpired top=20",
                world.Platform.AllCalls);

            // A twenty-first is not.
            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("c", "c", UnboundId(200))).AssertRejected(TextErrors.LimitDrafts);
            Assert.Equal(before, world.ServiceRows());

            // One that exists can be saved again at the limit, and a draft at a record too.
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("b mehr", "b mehr", TextWorld.DraftId, 2)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("d", "d", 2)).AssertDone();

            // A dead draft under the key of the request counts as none: it is a new one.
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("e", "e", UnboundId(100))).AssertRejected(TextErrors.LimitDrafts);

            // Once one has died there is room again.
            world.Platform.Advance(TimeSpan.FromHours(TextLimits.DraftTtlHours));
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("c", "c", UnboundId(200))).AssertDone();
        }

        // ---- LIMIT_DAILY_BYTES -------------------------------------------------------------

        [Fact]
        public void the_usage_of_a_day_counts_what_a_request_stores_in_addition()
        {
            var world = new TextWorld();
            string key = TextKeys.Usage(TextWorld.Id(TextWorld.Caller), world.Now);
            Assert.Equal("u|" + TextWorld.Id(TextWorld.Caller) + "|20261222", key);

            // The first draft of the day creates the row. Size: the units of Markdown and data, times two.
            world.Send(TextWorld.Caller, world.SaveDraft("12345", "12345")).AssertDone();
            FakeRow usage = world.UsageRow(TextWorld.Caller);
            int first = (5 + "{\"directory\":[]}".Length) * 2;
            Assert.Equal(42, first);
            Assert.Equal(first, usage.Values.Number(TextColumns.Size));
            Assert.Equal(first, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Equal(FakePlatform.SystemUserId, usage.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, usage.CreatedBy);
            Assert.Equal(RowKinds.Usage, usage.Kind);
            Assert.Equal(TextWorld.Id(TextWorld.Caller), usage.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(world.Now, usage.Values.Time(TextColumns.SavedOn));
            Assert.Equal(
                new DateTime(2026, 12, 22, 0, 0, 0, DateTimeKind.Utc).AddHours(TextLimits.UsageRowTtlHours),
                usage.Values.Time(TextColumns.ExpiresOn));

            // A draft that grows counts by what it grew.
            world.Platform.Advance(TimeSpan.FromSeconds(30));
            world.Send(TextWorld.Caller, world.SaveDraft("1234567", "1234567", 2)).AssertDone();
            Assert.Equal(first + 4, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Equal(world.Now, world.UsageRow(TextWorld.Caller).Values.Time(TextColumns.SavedOn));

            // Without growth the usage row is not touched at all: not read, not written.
            string version = world.UsageRow(TextWorld.Caller).Version;
            world.Send(TextWorld.Caller, world.SaveDraft("123", "123", 3)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("abc", "abc", 4)).AssertDone();
            Assert.Equal(version, world.UsageRow(TextWorld.Caller).Version);
            foreach (string call in world.Platform.LastCalls)
            {
                Assert.DoesNotContain("u|", call);
            }

            // The directory counts as it was sent, character for character.
            string data = "{\"directory\":[{\"name\":\"Kim\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"}]}";
            world.Send(TextWorld.Caller, world.SaveDraft("abc", "abc", 5).Set(TextColumns.Data, data)).AssertDone();
            Assert.Equal((3 + data.Length) * 2, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Equal(data, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Data));
            Assert.Equal(
                first + 4 + ((3 + data.Length) * 2) - ((3 + 16) * 2),
                world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));

            // A draft of another user has its own row; a draft for an unsaved record counts into the same one.
            world.GrantHost(TextWorld.Other, true, true, true);
            world.Send(TextWorld.Other, world.SaveDraft("12345", "12345")).AssertDone();
            Assert.Equal(first, world.UsageRow(TextWorld.Other).Values.Number(TextColumns.Size));
            int soFar = world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size).Value;
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("12345", "12345")).AssertDone();
            Assert.Equal(soFar + first, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
        }

        [Fact]
        public void a_dead_draft_counts_as_none_and_a_new_day_begins_at_zero()
        {
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, new string('x', 500), "x", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.DraftRow(TextWorld.Caller).Values[TextColumns.Size] = 1032;

            // The dead draft is overwritten, whatever its sequence number, and its size does not offset the new one.
            world.Send(TextWorld.Caller, world.SaveDraft("12345", "12345")).AssertDone();
            Assert.Equal(42, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Equal(1, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Sequence));

            // After midnight (UTC) the user has another row.
            FakeRow yesterday = world.UsageRow(TextWorld.Caller);
            world.Platform.Advance(TimeSpan.FromHours(4.5));
            Assert.Equal(new DateTime(2026, 12, 23, 0, 0, 0, DateTimeKind.Utc), world.Now);
            world.Send(TextWorld.Caller, world.SaveDraft("1234567", "1234567", 2)).AssertDone();
            FakeRow today = world.UsageRow(TextWorld.Caller);
            Assert.NotEqual(yesterday.Id, today.Id);
            Assert.Equal("u|" + TextWorld.Id(TextWorld.Caller) + "|20261223", today.Key);
            Assert.Equal(4, today.Values.Number(TextColumns.Size));
            Assert.Equal(42, world.Platform.Row(yesterday.Id).Values.Number(TextColumns.Size));
        }

        [Fact]
        public void at_the_limit_of_the_day_only_the_lock_is_written()
        {
            var world = new TextWorld();
            Assert.Equal(67108864, TextLimits.DailyBytesPerUser);
            FakeRow usage = world.Usage(TextWorld.Caller, TextLimits.DailyBytesPerUser - 42);

            // The rows next to it: the usage of somebody else on this day, and the
            // caller's own of the day before.
            world.Usage(TextWorld.Other, 7);
            world.Platform.AddRow(
                RowKinds.Usage,
                TextKeys.Usage(TextWorld.Id(TextWorld.Caller), world.Now.AddDays(-1)),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Caller))
                    .Set(TextColumns.Size, TextLimits.DailyBytesPerUser)
                    .Set(TextColumns.SavedOn, world.Now.AddDays(-1))
                    .Set(TextColumns.ExpiresOn, world.Now.Date.AddDays(-1).AddHours(TextLimits.UsageRowTtlHours)));

            // Exactly up to the limit is allowed.
            world.Send(TextWorld.Caller, world.SaveDraft("12345", "12345")).AssertDone();
            Assert.Equal(TextLimits.DailyBytesPerUser, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));

            // One unit more is not. The request had to lock the row before it could know.
            world.Platform.Advance(TimeSpan.FromSeconds(5));
            string version = world.UsageRow(TextWorld.Caller).Version;
            RowValues usedBefore = world.UsageRow(TextWorld.Caller).Values.Copy();
            string draft = world.DraftRow(TextWorld.Caller).Version;
            Func<FakeRow, bool> everyOtherRow = row => row.Kind != RowKinds.Request && row.Id != usage.Id;
            string others = world.Platform.Fingerprint(everyOtherRow);
            // The settings, the draft, and the two rows of usage that are not this one.
            Assert.Equal(4, others.Split('\n').Length);
            world.Send(TextWorld.Caller, world.SaveDraft("123456", "123456", 2)).AssertRejected(TextErrors.LimitDailyBytes);
            Assert.Equal(others, world.Platform.Fingerprint(everyOtherRow));
            FakeRow after = world.UsageRow(TextWorld.Caller);
            Assert.Equal(usage.Id, after.Id);
            Assert.NotEqual(version, after.Version);
            Assert.Equal(TextLimits.DailyBytesPerUser, after.Values.Number(TextColumns.Size));
            Assert.Equal(world.Now, after.Values.Time(TextColumns.SavedOn));
            Assert.Equal(draft, world.DraftRow(TextWorld.Caller).Version);
            Assert.Equal(1, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Sequence));

            // What this one rejection has written is what the contract excepts (§6.12):
            // of the usage row the time it was saved, and nothing else. Amount and expiry
            // are as they were, nothing is rolled back and nothing is created.
            TestJson writes = TestData.Contract["requestRow"]["rejectionWrites"];
            Assert.Equal("nothing", writes["otherwise"].AsString());
            Assert.Single(writes["exceptions"].Members);
            TestJson excepted = writes["exceptions"][TextErrors.LimitDailyBytes];
            Assert.Contains(new KeyValuePair<string, int>(excepted["row"].AsString(), RowKinds.Usage), RowKinds.All);
            Assert.Equal(new[] { TextColumns.SavedOn }, excepted["columns"].Strings());
            Assert.NotEqual(usedBefore.Time(TextColumns.SavedOn), after.Values.Time(TextColumns.SavedOn));
            Assert.Equal(usedBefore.Time(TextColumns.ExpiresOn), after.Values.Time(TextColumns.ExpiresOn));
            var columns = new HashSet<string>(usedBefore.Names, StringComparer.Ordinal);
            columns.UnionWith(after.Values.Names);
            foreach (string column in columns)
            {
                if (!excepted["columns"].Strings().Contains(column))
                {
                    Assert.True(Equals(usedBefore[column], after.Values[column]), column + " of the usage row changed");
                }
            }

            // Order of the four steps: query, lock write without a version check, read, and then no fourth.
            var calls = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.Contains(" u|") || call.Contains("usage"))
                {
                    calls.Add(call);
                }
            }

            string key = usage.Key;
            Assert.Equal(
                new[]
                {
                    "rows.query by key " + key + " top=1",
                    "rows.update usage " + key + " without version",
                    "rows.query by key " + key + " top=1",
                },
                calls.GetRange(calls.Count - 3, 3));

            // Getting shorter, or staying as long, still works at the limit; so does everything that stores nothing.
            world.Send(TextWorld.Caller, world.SaveDraft("abcde", "abcde", 2)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("abc", "abc", 3)).AssertDone();
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
        }

        private static int CountOf(IReadOnlyList<string> calls, string call)
        {
            int count = 0;
            foreach (string made in calls)
            {
                count += made == call ? 1 : 0;
            }

            return count;
        }
    }
}
