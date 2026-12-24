using System;
using System.Collections.Generic;
using System.Globalization;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// `cleanup.run` and its lock protocol (contract §8.1; mandatory tests of §6.13 rule 11).
    /// </summary>
    public sealed class TextCleanupTests
    {
        private const string OtherRecord = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

        private static TestJson Run(TextWorld world, Guid? user = null)
        {
            TextAnswer answer = world.Send(user ?? TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
            answer.AssertDone();
            Assert.Equal(new[] { "state", "deleted", "emptied" }, Names(answer.Result));
            return answer.Result;
        }

        private static List<string> Names(TestJson value)
        {
            var names = new List<string>();
            foreach (KeyValuePair<string, TestJson> member in value.Members)
            {
                names.Add(member.Key);
            }

            return names;
        }

        private static FakeRow Lock(TextWorld world)
        {
            return world.Platform.RowByKey(CleanupSpecs.LockKey);
        }

        private static TestJson State(TextWorld world)
        {
            return TestJson.Parse(Lock(world).Values.Text(TextColumns.Data));
        }

        private static string Stamp(DateTime time)
        {
            return time.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'", CultureInfo.InvariantCulture);
        }

        private static string NumberedId(string head, int index)
        {
            return head + "-0000-4000-8000-" + index.ToString("x12", CultureInfo.InvariantCulture);
        }

        private static void DeadUsageRows(TextWorld world, int count)
        {
            for (int index = 0; index < count; index++)
            {
                world.Platform.AddRow(
                    RowKinds.Usage,
                    "u|" + NumberedId("c0000000", index) + "|20261218",
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.Size, 10).Set(TextColumns.ExpiresOn, world.Now.AddDays(-2)));
            }
        }

        private static void LiveDrafts(TextWorld world, int count)
        {
            for (int index = 0; index < count; index++)
            {
                world.Platform.AddRow(
                    RowKinds.Draft,
                    TextKeys.Draft(TextWorld.Table, NumberedId("c1000000", index), TextWorld.Field, TextWorld.Id(TextWorld.Other)),
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.ExpiresOn, world.Now.AddDays(1)));
            }
        }

        private static FakeRow LockRow(TextWorld world, DateTime? started, bool open, DateTime? lastCall, DateTime? finished, string cursors = "{}")
        {
            Func<DateTime?, string> text = time => time.HasValue ? "\"" + Stamp(time.Value) + "\"" : "null";
            return world.Platform.AddRow(
                RowKinds.Maintenance,
                CleanupSpecs.LockKey,
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.Data, "{\"runStartedOn\":" + text(started) + ",\"runOpen\":" + (open ? "true" : "false")
                        + ",\"cursors\":" + cursors + ",\"lastCallOn\":" + text(lastCall) + ",\"lastFinishedOn\":" + text(finished) + "}")
                    .Set(TextColumns.SavedOn, lastCall ?? world.Now));
        }

        // ---- mentions: the delivery is asked for once more -----------------------------------

        [Theory]
        [InlineData(TextColumns.InAppStatus, ChannelStatuses.Pending, 86400, false)]
        [InlineData(TextColumns.InAppStatus, ChannelStatuses.Pending, 86401, true)]
        [InlineData(TextColumns.EmailStatus, ChannelStatuses.Pending, 86401, true)]
        [InlineData(TextColumns.TeamsStatus, ChannelStatuses.Pending, 86401, true)]
        [InlineData(TextColumns.ShareStatus, ShareStatuses.Pending, 86401, true)]
        [InlineData(TextColumns.EmailStatus, ChannelStatuses.Sending, 1, true)]
        [InlineData(TextColumns.EmailStatus, ChannelStatuses.Sending, 900000, true)]
        [InlineData(TextColumns.ShareStatus, ShareStatuses.Granted, 900000, false)]
        [InlineData(TextColumns.EmailStatus, ChannelStatuses.Failed, 900000, false)]
        public void a_delivery_that_hangs_or_waits_for_its_confirmation_is_asked_for_once_more(
            string column, int status, int secondsAgo, bool again)
        {
            // Open or closed: the episode has nothing to do with it.
            foreach (bool open in new[] { true, false })
            {
                var world = new TextWorld();
                FakeRow mention = world.Mention(TextWorld.Other, open: open, requestedOn: world.Now.AddSeconds(-secondsAgo));
                mention.Values[column] = status;
                RowValues before = mention.Values.Copy();

                TestJson result = Run(world);
                Assert.Equal("finished", result["state"].AsString());
                Assert.Equal(0, result["deleted"].AsInt());
                Assert.Equal(0, result["emptied"].AsInt());
                Assert.Equal(again ? new[] { mention.Id } : new Guid[0], world.Platform.DeliveriesRequested);
                Assert.Equal(again, new List<string>(world.Platform.AllCalls).Contains("rows.update mention " + mention.Key + " without version"));

                // Not one value is another: the cool-down and the deadlines hang on that time.
                FakeRow after = world.MentionRow(TextWorld.Other);
                Assert.Equal(new HashSet<string>(before.Names), new HashSet<string>(after.Values.Names));
                foreach (string name in before.Names)
                {
                    Assert.True(Equals(before[name], after.Values[name]), name + " changed");
                }
            }
        }

        [Fact]
        public void what_the_delivery_writes_while_it_is_asked_for_again_stays()
        {
            var world = new TextWorld();
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddDays(-2), inApp: ChannelStatuses.Pending);
            bool ran = false;
            world.Platform.BeforeCall = call =>
            {
                if (!ran && call.StartsWith("rows.update mention", StringComparison.Ordinal))
                {
                    ran = true;
                    world.Platform.AsPlugin(TextWorld.Stranger, services =>
                    {
                        services.Rows.UpdateLocking(mention.Id, new RowValues().Set(TextColumns.InAppStatus, ChannelStatuses.Failed));
                        return true;
                    });
                }
            };

            // No conflict that would take the whole call back, and nothing overwritten.
            Assert.Equal("finished", Run(world)["state"].AsString());
            Assert.True(ran);
            Assert.Equal(ChannelStatuses.Failed, world.MentionRow(TextWorld.Other).Values.Number(TextColumns.InAppStatus));
        }

        [Fact]
        public void a_planted_mention_is_deleted_and_nobody_is_asked_to_deliver_it()
        {
            var world = new TextWorld();
            FakeRow planted = world.Mention(
                TextWorld.Other,
                requestedOn: world.Now.AddDays(-2),
                owner: TextWorld.Caller,
                inApp: ChannelStatuses.Pending);
            Assert.Equal(1, Run(world)["deleted"].AsInt());
            Assert.Null(world.Platform.Row(planted.Id));
            Assert.Empty(world.Platform.DeliveriesRequested);
        }

        // ---- versions without any formatting ---------------------------------------------------

        [Fact]
        public void a_version_without_formatting_does_not_age_and_is_emptied_when_its_column_is_protected()
        {
            // It holds no text, only who the text names.
            var world = new TextWorld();
            FakeRow version = world.FieldState(null, "Hallo Person 0", 3);
            version.Values[TextColumns.Data] = TextWorld.Directory(TextWorld.Other);
            string before = version.Version;
            world.Platform.Advance(TimeSpan.FromDays(400));
            Assert.Equal(0, Run(world)["emptied"].AsInt());
            Assert.Equal(before, world.FieldStateRow().Version);
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.DoesNotContain("hosts.query", call);
            }

            // The column is protected: the names must not stay readable beside it.
            world.Account.Columns[TextWorld.Field].Secured = true;
            world.Platform.Advance(TimeSpan.FromHours(2));
            Assert.Equal(1, Run(world)["emptied"].AsInt());
            RowValues emptied = world.FieldStateRow().Values;
            Assert.Equal(TextWorld.Directory(), emptied.Text(TextColumns.Data));
            Assert.Equal(PlainText.Hash(string.Empty), emptied.Text(TextColumns.PlainHash));
            Assert.Equal(4, emptied.Number(TextColumns.Version));

            // Once is enough: an emptied version does not come up again.
            world.Platform.Advance(TimeSpan.FromHours(2));
            Assert.Equal(0, Run(world)["emptied"].AsInt());
            Assert.Equal(4, world.FieldStateRow().Values.Number(TextColumns.Version));
        }

        // ---- the lock protocol -------------------------------------------------------------

        [Fact]
        public void the_first_call_creates_the_lock_row_and_goes_through_every_phase()
        {
            var world = new TextWorld();
            Assert.Null(Lock(world));

            // Dead: a usage row, a draft, a draft for an unsaved record, a request, and a request without an expiry.
            DeadUsageRows(world, 1);
            world.Draft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.UnboundDraft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now.AddSeconds(-1));
            FakeRow deadRequest = world.OldRequest(TextWorld.Other, world.Now);
            FakeRow forgotten = world.OldRequest(TextWorld.Other, null);

            // Alive: the same kinds, and they stay.
            FakeRow usage = world.Usage(TextWorld.Caller, 5);
            FakeRow draft = world.Draft(TextWorld.Caller, "a", "a", expiresOn: world.Now.AddSeconds(1));
            FakeRow request = world.OldRequest(TextWorld.Caller, world.Now.AddSeconds(1));
            FakeRow young = world.Platform.AddRow(
                RowKinds.Request,
                TextKeys.Request(NumberedId("c2000000", 1)),
                TextWorld.Caller,
                new RowValues().Set(TextColumns.RequestKind, RequestKinds.FieldRead),
                world.Now.AddMinutes(-TextLimits.RequestTtlMinutes));
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));

            TestJson result = Run(world);
            Assert.Equal("finished", result["state"].AsString());
            Assert.Equal(5, result["deleted"].AsInt());
            Assert.Equal(0, result["emptied"].AsInt());
            Assert.Null(world.Platform.Row(deadRequest.Id));
            Assert.Null(world.Platform.Row(forgotten.Id));
            Assert.Null(world.DraftRow(TextWorld.Other));
            Assert.Null(world.UnboundDraftRow(TextWorld.Other));
            foreach (FakeRow alive in new[] { usage, draft, request, young, settings })
            {
                Assert.NotNull(world.Platform.Row(alive.Id));
            }

            // The lock row is the plug-in's own, and its state has the fields of the contract.
            FakeRow lockRow = Lock(world);
            Assert.Equal(FakePlatform.SystemUserId, lockRow.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, lockRow.CreatedBy);
            Assert.Equal(RowKinds.Maintenance, lockRow.Kind);
            Assert.Equal(world.Now, lockRow.Values.Time(TextColumns.SavedOn));
            Assert.False(lockRow.Values.Has(TextColumns.ExpiresOn));
            TestJson state = State(world);
            var fields = new List<string>();
            foreach (TestJson field in TestData.Contract["cleanup"]["state"].Items)
            {
                fields.Add(field["name"].AsString());
            }

            Assert.Equal(fields, Names(state));
            Assert.Equal(Stamp(world.Now), state["runStartedOn"].AsString());
            Assert.False(state["runOpen"].AsBool());
            Assert.Empty(state["cursors"].Members);
            Assert.Equal(Stamp(world.Now), state["lastCallOn"].AsString());
            Assert.Equal(Stamp(world.Now), state["lastFinishedOn"].AsString());

            // The five steps, in their order.
            Assert.Equal(
                new[] { "readUnlocked", "lock", "readState", "work", "writeState" },
                TestData.Contract["cleanup"]["protocol"].Strings());
            var lockCalls = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.Contains("x|cleanup"))
                {
                    lockCalls.Add(call);
                }
            }

            Assert.Equal(
                new[]
                {
                    "rows.query by key x|cleanup top=1",
                    "rows.create maintenance x|cleanup",
                    "rows.query by key x|cleanup top=1",
                    "rows.update maintenance x|cleanup without version",
                },
                lockCalls);

            // Everybody learns of it.
            TestJson read = world.Send(TextWorld.Stranger, world.ColumnRequest(RequestKinds.SettingsRead)).Result;
            Assert.Equal(Stamp(world.Now), read["cleanup"]["lastRunOn"].AsString());
            Assert.False(read["cleanup"]["due"].AsBool());
        }

        [Fact]
        public void anybody_with_the_role_can_call_it_and_no_column_has_to_be_enabled()
        {
            var world = new TextWorld(enabled: false);
            world.OldRequest(TextWorld.Other, world.Now);
            Assert.False(TextContractTests.Flag(TestData.Contract["client"]["cleanupSequence"]["needsEnabledColumn"]));
            TestJson result = Run(world, TextWorld.Stranger);
            Assert.Equal("finished", result["state"].AsString());
            Assert.Equal(1, result["deleted"].AsInt());
        }

        [Fact]
        public void a_call_before_the_gap_has_passed_is_skipped_and_writes_nothing()
        {
            var world = new TextWorld();
            Run(world);
            DateTime ran = world.Now;
            world.OldRequest(TextWorld.Other, world.Now);

            Action<TimeSpan, string> after = (time, expected) =>
            {
                world.Platform.Now = ran + time;
                string version = Lock(world).Version;
                string before = world.ServiceRows();
                int from = world.Platform.AllCalls.Count;
                TestJson result = Run(world);
                Assert.Equal(expected, result["state"].AsString());
                if (expected != "skipped")
                {
                    return;
                }

                Assert.Equal(0, result["deleted"].AsInt());
                Assert.Equal(0, result["emptied"].AsInt());
                Assert.Equal(version, Lock(world).Version);
                Assert.Equal(before, world.ServiceRows());
                for (int index = from; index < world.Platform.AllCalls.Count; index++)
                {
                    string call = world.Platform.AllCalls[index];
                    Assert.False(
                        call.StartsWith("rows.update", StringComparison.Ordinal)
                            || call.StartsWith("rows.create", StringComparison.Ordinal)
                            || call.StartsWith("rows.delete", StringComparison.Ordinal),
                        "a skipped call wrote: " + call);
                }
            };

            // No run is open and the last one began less than 60 minutes ago.
            Assert.Equal(60, TextLimits.CleanupIntervalMinutes);
            after(TimeSpan.FromSeconds(1), "skipped");
            after(TimeSpan.FromMinutes(30), "skipped");
            after(TimeSpan.FromMinutes(60) - TimeSpan.FromSeconds(1), "skipped");
            after(TimeSpan.FromMinutes(60), "finished");
            Assert.Equal(Stamp(ran.AddMinutes(60)), State(world)["runStartedOn"].AsString());
        }

        [Fact]
        public void an_open_run_goes_on_ten_seconds_after_the_last_call_at_the_earliest()
        {
            var world = new TextWorld();
            DeadUsageRows(world, 120);
            Assert.Equal("running", Run(world)["state"].AsString());
            DateTime first = world.Now;
            Assert.Equal(10, TextLimits.CleanupCallGapSeconds);

            world.Platform.Advance(TimeSpan.FromSeconds(9));
            string version = Lock(world).Version;
            Assert.Equal("skipped", Run(world)["state"].AsString());
            Assert.Equal(version, Lock(world).Version);

            // Only the calls that worked count for the gap: the skipped one did not move it.
            world.Platform.Advance(TimeSpan.FromSeconds(1));
            Assert.Equal("finished", Run(world)["state"].AsString());
            TestJson state = State(world);
            Assert.Equal(Stamp(first), state["runStartedOn"].AsString());
            Assert.Equal(Stamp(first.AddSeconds(10)), state["lastCallOn"].AsString());
            Assert.Equal(Stamp(first.AddSeconds(10)), state["lastFinishedOn"].AsString());
        }

        [Fact]
        public void too_soon_is_what_lies_closer_than_the_limit_before_now_or_after_it()
        {
            // A time ahead by moments is that of a call this one has waited for. One ahead
            // by more is there because the clock was set back, and does not hold it up.
            Func<TimeSpan?, bool, TimeSpan?, string> after = (started, open, lastCall) =>
            {
                var world = new TextWorld();
                LockRow(
                    world,
                    started.HasValue ? world.Now + started.Value : (DateTime?)null,
                    open,
                    lastCall.HasValue ? world.Now + lastCall.Value : (DateTime?)null,
                    null,
                    open ? "{\"usage\":\"\"}" : "{}");
                string state = Run(world)["state"].AsString();
                if (state == "finished")
                {
                    // From here on the times are the plug-in's again.
                    Assert.Equal(Stamp(world.Now), State(world)["lastCallOn"].AsString());
                }

                return state;
            };
            TimeSpan second = TimeSpan.FromSeconds(1);
            TimeSpan year = TimeSpan.FromDays(365);
            TimeSpan interval = TimeSpan.FromMinutes(TextLimits.CleanupIntervalMinutes);
            TimeSpan gap = TimeSpan.FromSeconds(TextLimits.CleanupCallGapSeconds);

            // No run is open: the beginning of the last one counts.
            Assert.Equal("finished", after(interval, false, null));
            Assert.Equal("skipped", after(interval - second, false, null));
            Assert.Equal("skipped", after(second, false, null));
            Assert.Equal("skipped", after(TimeSpan.Zero, false, null));
            Assert.Equal("skipped", after(second - interval, false, null));
            Assert.Equal("finished", after(-interval, false, null));

            // The last call that worked counts also while a run is open.
            foreach (bool open in new[] { false, true })
            {
                TimeSpan began = open ? -second : -year;
                Assert.Equal("finished", after(began, open, gap));
                Assert.Equal("skipped", after(began, open, gap - second));
                Assert.Equal("skipped", after(began, open, second));
                Assert.Equal("skipped", after(began, open, TimeSpan.Zero));
                Assert.Equal("skipped", after(began, open, second - gap));
                Assert.Equal("finished", after(began, open, -gap));
            }

            // One of the two rules is enough, and a clock set back by a year stops neither.
            Assert.Equal("skipped", after(year, false, -second));
            Assert.Equal("skipped", after(-second, false, year));
            Assert.Equal("finished", after(year, false, year));
        }

        [Fact]
        public void a_state_nobody_can_read_counts_as_no_state()
        {
            foreach (string data in new[]
            {
                "kaputt",
                "[]",
                "{}",
                "{\"runStartedOn\":\"gestern\",\"runOpen\":false,\"cursors\":{},\"lastCallOn\":null,\"lastFinishedOn\":null}",
                "{\"runStartedOn\":\"2026-12-22T19:29:00Z\",\"runOpen\":true,\"cursors\":{\"farbe\":\"x\"},\"lastCallOn\":\"2026-12-22T19:29:59Z\",\"lastFinishedOn\":null}",
                "{\"runStartedOn\":\"2026-12-22T19:29:00Z\",\"runOpen\":\"ja\",\"cursors\":{},\"lastCallOn\":\"2026-12-22T19:29:59Z\",\"lastFinishedOn\":null}",
            })
            {
                var world = new TextWorld();
                world.OldRequest(TextWorld.Other, world.Now);
                FakeRow lockRow = world.Platform.AddRow(
                    RowKinds.Maintenance,
                    CleanupSpecs.LockKey,
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.Data, data));

                TestJson result = Run(world);
                Assert.True(result["state"].AsString() == "finished", data + " ended as " + result["state"].AsString());
                Assert.Equal(1, result["deleted"].AsInt());

                // The row stays the same row; its state is written anew.
                Assert.Equal(lockRow.Id, Lock(world).Id);
                Assert.Equal(Stamp(world.Now), State(world)["runStartedOn"].AsString());
                Assert.Contains("rows.update maintenance x|cleanup without version", world.Platform.AllCalls);
            }
        }

        // ---- the share of a phase ------------------------------------------------------------

        [Fact]
        public void a_phase_with_more_dead_rows_than_its_share_does_not_hold_up_the_others()
        {
            var world = new TextWorld();
            Assert.Equal(200, TextLimits.CleanupRowsPerCall);
            Assert.Equal(5, CleanupSpecs.Phases.Count);
            Assert.Equal("equalShare", TestData.Contract["cleanup"]["quota"].AsString());

            DeadUsageRows(world, 60);
            world.FieldState("alt", "ein alter Text", 2, staleSince: world.Now.AddDays(-8));
            for (int index = 0; index < 3; index++)
            {
                world.OldRequest(TextWorld.Other, world.Now.AddMinutes(-1));
            }

            world.Draft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);

            // Five phases are open: each may change 40 rows.
            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(40 + 1 + 3, first["deleted"].AsInt());
            Assert.Equal(1, first["emptied"].AsInt());
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.Markdown));

            // Only the phase that is not through keeps a cursor: the last key it handled.
            TestJson state = State(world);
            Assert.True(state["runOpen"].AsBool());
            Assert.True(state["lastFinishedOn"].IsNull);
            Assert.Equal(new[] { "usage" }, Names(state["cursors"]));
            Assert.Equal("u|" + NumberedId("c0000000", 39) + "|20261218", state["cursors"]["usage"].AsString());
            DateTime began = world.Now;

            // What dies meanwhile in a phase that is through waits for the next run.
            world.Platform.Advance(TimeSpan.FromSeconds(10));
            FakeRow later = world.OldRequest(TextWorld.Other, world.Now.AddMinutes(-1));

            // One phase is open now: it may change all 200.
            TestJson second = Run(world);
            Assert.Equal("finished", second["state"].AsString());
            Assert.Equal(20, second["deleted"].AsInt());
            Assert.NotNull(world.Platform.Row(later.Id));
            Assert.Contains("rows.query by key range u|% after cursor order=KeyAscending top=5000", world.Platform.AllCalls);
            foreach (string call in world.Platform.LastCalls)
            {
                Assert.DoesNotContain("range r|", call);
            }

            state = State(world);
            Assert.False(state["runOpen"].AsBool());
            Assert.Empty(state["cursors"].Members);
            Assert.Equal(Stamp(began), state["runStartedOn"].AsString());
            Assert.Equal(Stamp(world.Now), state["lastFinishedOn"].AsString());
        }

        [Fact]
        public void a_phase_looks_at_its_share_of_rows_and_goes_on_behind_its_cursor()
        {
            var world = new TextWorld();
            Assert.Equal(5000, TextLimits.CleanupScanRowsPerCall);

            // More living drafts than a phase may look at in one call, and a dead one behind them.
            LiveDrafts(world, 1300);
            FakeRow dead = world.UnboundDraft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            FakeRow deadRequest = world.OldRequest(TextWorld.Other, world.Now);

            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(1, first["deleted"].AsInt());
            Assert.Null(world.Platform.Row(deadRequest.Id));
            Assert.NotNull(world.Platform.Row(dead.Id));
            TestJson state = State(world);
            Assert.Equal(new[] { "draft" }, Names(state["cursors"]));
            Assert.Equal(
                TextKeys.Draft(TextWorld.Table, NumberedId("c1000000", 999), TextWorld.Field, TextWorld.Id(TextWorld.Other)),
                state["cursors"]["draft"].AsString());

            world.Platform.Advance(TimeSpan.FromSeconds(10));
            TestJson second = Run(world);
            Assert.Equal("finished", second["state"].AsString());
            Assert.Equal(1, second["deleted"].AsInt());
            Assert.Null(world.Platform.Row(dead.Id));

            // Behind the cursor in the first key range, then the second range from its beginning.
            var asked = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("rows.query by key range d", StringComparison.Ordinal))
                {
                    asked.Add(call);
                }
            }

            Assert.Equal(
                new[]
                {
                    "rows.query by key range d|% order=KeyAscending top=1000",
                    "rows.query by key range d|% after cursor order=KeyAscending top=5000",
                    "rows.query by key range dn|% order=KeyAscending top=4700",
                },
                asked);
        }

        [Fact]
        public void a_full_page_in_the_last_key_range_of_a_phase_does_not_end_the_phase()
        {
            // Exactly as many living usage rows as the phase may look at in a call with five
            // phases open, and a dead one behind them. A page that is full says nothing
            // about what lies behind it, also where no further key range follows.
            var world = new TextWorld();
            int share = TextLimits.CleanupScanRowsPerCall / 5;
            for (int index = 0; index < share; index++)
            {
                world.Platform.AddRow(
                    RowKinds.Usage,
                    "u|" + NumberedId("c0000000", index) + "|20261222",
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.Size, 10).Set(TextColumns.ExpiresOn, world.Now.AddDays(1)));
            }

            FakeRow dead = world.Platform.AddRow(
                RowKinds.Usage,
                "u|" + NumberedId("c0000001", 0) + "|20261218",
                FakePlatform.SystemUserId,
                new RowValues().Set(TextColumns.Size, 10).Set(TextColumns.ExpiresOn, world.Now.AddDays(-2)));

            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(0, first["deleted"].AsInt());
            Assert.Equal(new[] { "usage" }, Names(State(world)["cursors"]));
            Assert.Equal("u|" + NumberedId("c0000000", share - 1) + "|20261222", State(world)["cursors"]["usage"].AsString());
            Assert.NotNull(world.Platform.Row(dead.Id));

            world.Platform.Advance(TimeSpan.FromSeconds(10));
            TestJson second = Run(world);
            Assert.Equal("finished", second["state"].AsString());
            Assert.Equal(1, second["deleted"].AsInt());
            Assert.Null(world.Platform.Row(dead.Id));
        }

        // ---- versions --------------------------------------------------------------------------

        [Fact]
        public void versions_of_a_table_that_is_gone_and_of_a_protected_column_are_emptied_at_once()
        {
            var world = new TextWorld();

            // A table the model no longer has, with two versions.
            var gone = new List<FakeRow>();
            for (int index = 0; index < 2; index++)
            {
                string record = NumberedId("c3000000", index);
                gone.Add(world.Platform.AddRow(
                    RowKinds.Fieldstate,
                    TextKeys.FieldState("oldtable", record, "body"),
                    FakePlatform.SystemUserId,
                    new RowValues()
                        .Set(TextColumns.RecordTable, "oldtable")
                        .Set(TextColumns.RecordId, record)
                        .Set(TextColumns.SourceField, "body")
                        .Set(TextColumns.Markdown, "**bleibt** nicht")
                        .Set(TextColumns.PlainHash, PlainText.Hash("bleibt nicht"))
                        .Set(TextColumns.Version, 3)
                        .Set(TextColumns.RulesVersion, 1)
                        .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Other))
                        .Set(TextColumns.Data, "{\"directory\":[{\"name\":\"A\",\"userId\":\"" + TextWorld.Id(TextWorld.Other) + "\"}]}")
                        .Set(TextColumns.SavedOn, world.Now.AddDays(-1))));
            }

            // A column that got column security, with a version that fits and has no mark.
            world.Account.AddColumn("secret").Secured = true;
            FakeRow secured = world.Platform.AddRow(
                RowKinds.Fieldstate,
                TextKeys.FieldState(TextWorld.Table, TextWorld.RecordId, "secret"),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, TextWorld.Table)
                    .Set(TextColumns.RecordId, TextWorld.RecordId)
                    .Set(TextColumns.SourceField, "secret")
                    .Set(TextColumns.Markdown, "**x**")
                    .Set(TextColumns.PlainHash, PlainText.Hash("x"))
                    .Set(TextColumns.Version, 1));

            // A version of a supported column that fits: it is not touched.
            FakeRow current = world.FieldState("Fassung", TextWorld.Plain, 4);
            string currentVersion = current.Version;

            TestJson result = Run(world);
            Assert.Equal("finished", result["state"].AsString());
            Assert.Equal(3, result["emptied"].AsInt());
            Assert.Equal(0, result["deleted"].AsInt());
            Assert.Equal(currentVersion, world.Platform.Row(current.Id).Version);

            // Emptied means: the row stays and holds nothing that was in the field.
            foreach (FakeRow row in gone)
            {
                FakeRow emptied = world.Platform.Row(row.Id);
                Assert.False(emptied.Values.Has(TextColumns.Markdown));
                Assert.Equal("{\"directory\":[]}", emptied.Values.Text(TextColumns.Data));
                Assert.Equal(PlainText.Hash(string.Empty), emptied.Values.Text(TextColumns.PlainHash));
                Assert.Equal(4, emptied.Values.Number(TextColumns.Version));
                Assert.Equal(TextWorld.Id(FakePlatform.SystemUserId), emptied.Values.Text(TextColumns.ActorUserId));
                Assert.Equal(TextRules.RulesVersion, emptied.Values.Number(TextColumns.RulesVersion));
                Assert.Equal(world.Now, emptied.Values.Time(TextColumns.SavedOn));
                Assert.False(emptied.Values.Has(TextColumns.StaleSince));
                Assert.Equal(FakePlatform.SystemUserId, emptied.OwnerId);
            }

            Assert.False(world.Platform.Row(secured.Id).Values.Has(TextColumns.Markdown));
            Assert.Equal(2, world.Platform.Row(secured.Id).Values.Number(TextColumns.Version));

            // No host table was read for it, and the metadata were asked once per table and column.
            int askedGone = 0;
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.False(call.StartsWith("hosts.", StringComparison.Ordinal), call);
                askedGone += call == "metadata.query oldtable|body" ? 1 : 0;
            }

            Assert.Equal(1, askedGone);
            Assert.Contains("metadata.query account|secret", world.Platform.AllCalls);
            Assert.Contains("metadata.query account|description", world.Platform.AllCalls);

            // An emptied version does not come up again.
            world.Platform.Advance(TimeSpan.FromHours(2));
            TestJson again = Run(world);
            Assert.Equal(0, again["emptied"].AsInt());
            Assert.DoesNotContain("metadata.query oldtable|body", world.Platform.LastCalls);
            Assert.Equal(4, world.Platform.Row(gone[0].Id).Values.Number(TextColumns.Version));
        }

        [Fact]
        public void versions_are_emptied_within_the_share_of_changes_of_their_phase()
        {
            // More versions of a table that is gone than one phase of four may change in a
            // call. They cost no look at a host table, and still not one more is emptied.
            var world = new TextWorld();
            int share = TextLimits.CleanupRowsPerCall / 5;
            for (int index = 0; index < share + 10; index++)
            {
                string record = NumberedId("c5000000", index);
                world.Platform.AddRow(
                    RowKinds.Fieldstate,
                    TextKeys.FieldState("oldtable", record, "body"),
                    FakePlatform.SystemUserId,
                    new RowValues()
                        .Set(TextColumns.RecordTable, "oldtable")
                        .Set(TextColumns.RecordId, record)
                        .Set(TextColumns.SourceField, "body")
                        .Set(TextColumns.Markdown, "**bleibt** nicht")
                        .Set(TextColumns.PlainHash, PlainText.Hash("bleibt nicht"))
                        .Set(TextColumns.Version, 1));
            }

            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(share, first["emptied"].AsInt());
            Assert.Equal(0, first["deleted"].AsInt());
            Assert.Equal(new[] { "stale" }, Names(State(world)["cursors"]));

            world.Platform.Advance(TimeSpan.FromSeconds(10));
            TestJson second = Run(world);
            Assert.Equal("finished", second["state"].AsString());
            Assert.Equal(10, second["emptied"].AsInt());
        }

        [Fact]
        public void the_clean_up_asks_the_metadata_without_the_cache()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 4);

            // A request a moment ago has filled the cache: the column is supported.
            world.Send(TextWorld.Caller, world.SaveDraft("a", "anders")).AssertDone();
            world.Account.Columns[TextWorld.Field].Secured = true;

            TestJson result = Run(world);
            Assert.Equal(1, result["emptied"].AsInt());
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.Markdown));
            Assert.Contains("cleanup.run", TestData.Contract["uncachedSupportCheck"].Strings());
        }

        [Fact]
        public void a_stale_version_is_emptied_after_seven_days_unless_it_fits_again()
        {
            Assert.Equal(7, TextLimits.StaleVersionDays);
            Func<TimeSpan, string, TextWorld> start = (staleFor, hostText) =>
            {
                var world = new TextWorld();
                world.Record.Text[TextWorld.Field] = hostText;
                world.FieldState("**alter** Text", "alter Text", 6, staleSince: world.Now - staleFor);
                return world;
            };
            TimeSpan week = TimeSpan.FromDays(7);

            // Seven days exactly: not yet. The host table is not even read.
            TextWorld notYet = start(week, "neuer Text");
            Assert.Equal(0, Run(notYet)["emptied"].AsInt());
            Assert.Equal("**alter** Text", notYet.FieldStateRow().Values.Text(TextColumns.Markdown));
            Assert.DoesNotContain("hosts.query account by primary key as system", notYet.Platform.AllCalls);

            // A second more: emptied. The clean-up reads the host column as SYSTEM, by the primary key.
            TextWorld due = start(week + TimeSpan.FromSeconds(1), "neuer Text");
            Assert.Equal(1, Run(due)["emptied"].AsInt());
            FakeRow emptied = due.FieldStateRow();
            Assert.False(emptied.Values.Has(TextColumns.Markdown));
            Assert.Equal(7, emptied.Values.Number(TextColumns.Version));
            Assert.False(emptied.Values.Has(TextColumns.StaleSince));
            Assert.Contains("hosts.query account by primary key as system", due.Platform.AllCalls);

            // The field has its old text back: only the mark is taken off, and that is not counted.
            TextWorld fits = start(week + TimeSpan.FromDays(30), "alter Text");
            TestJson result = Run(fits);
            Assert.Equal(0, result["emptied"].AsInt());
            Assert.Equal(0, result["deleted"].AsInt());
            FakeRow kept = fits.FieldStateRow();
            Assert.Equal("**alter** Text", kept.Values.Text(TextColumns.Markdown));
            Assert.Equal(6, kept.Values.Number(TextColumns.Version));
            Assert.False(kept.Values.Has(TextColumns.StaleSince));
            Assert.Equal(TextWorld.Id(TextWorld.Other), kept.Values.Text(TextColumns.ActorUserId));

            // The record is gone.
            TextWorld noRecord = start(week + TimeSpan.FromSeconds(1), "alter Text");
            noRecord.Account.Records.Clear();
            Assert.Equal(1, Run(noRecord)["emptied"].AsInt());

            // The text fits by its hash but is longer than there is Markdown for.
            string longText = new string('x', TextLimits.MarkdownMaxLength + 1);
            var oversize = new TextWorld();
            oversize.Record.Text[TextWorld.Field] = longText;
            oversize.FieldState("x", longText, 6, staleSince: oversize.Now - week - TimeSpan.FromSeconds(1));
            Assert.Equal(1, Run(oversize)["emptied"].AsInt());

            // A version without a mark is left alone, whatever the field says: reading marks, not the clean-up.
            var unmarked = new TextWorld();
            unmarked.FieldState("**alter** Text", "alter Text", 6);
            Assert.Equal(0, Run(unmarked)["emptied"].AsInt());
            Assert.Equal("**alter** Text", unmarked.FieldStateRow().Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void taking_a_mark_back_uses_the_share_of_changes_without_being_counted()
        {
            var world = new TextWorld();
            DateTime since = world.Now.AddDays(-8);

            // Sixty versions that fit their record again; five phases are open, so forty changes.
            for (int index = 0; index < 60; index++)
            {
                string record = NumberedId("c4000000", index);
                world.Account.AddRecord(new Guid(record), TextWorld.Field, "Text", TextWorld.Other, world.Now.AddDays(-30));
                world.FieldState("**Text**", "Text", 2, staleSince: since, recordId: record);
            }

            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(0, first["emptied"].AsInt());
            int marked = 0;
            int hostReads = 0;
            foreach (FakeRow row in world.Platform.Rows)
            {
                marked += row.Kind == RowKinds.Fieldstate && row.Values.Has(TextColumns.StaleSince) ? 1 : 0;
            }

            foreach (string call in world.Platform.AllCalls)
            {
                hostReads += call == "hosts.query account by primary key as system" ? 1 : 0;
            }

            Assert.Equal(20, marked);

            // Once the share is used up no further host record is read.
            Assert.Equal(40, hostReads);
            Assert.Equal(new[] { "stale" }, Names(State(world)["cursors"]));

            world.Platform.Advance(TimeSpan.FromSeconds(10));
            Assert.Equal("finished", Run(world)["state"].AsString());
            foreach (FakeRow row in world.Platform.Rows)
            {
                Assert.False(row.Kind == RowKinds.Fieldstate && row.Values.Has(TextColumns.StaleSince));
            }
        }

        // ---- calls that fail ---------------------------------------------------------------------

        [Fact]
        public void a_lookup_of_the_metadata_that_fails_empties_nothing_and_fails_the_call()
        {
            var world = new TextWorld();
            world.FieldState("**alter** Text", "alter Text", 6, staleSince: world.Now.AddDays(-30));
            world.OldRequest(TextWorld.Other, world.Now);
            DeadUsageRows(world, 2);
            string before = world.Platform.Fingerprint();

            // No answer is not "not supported": emptying cannot be taken back.
            world.Platform.FailWhen = call => call.StartsWith("metadata.query", StringComparison.Ordinal);
            FakeRequestError error = world.Refused(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
            Assert.Equal(TextErrors.Internal, error.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Null(Lock(world));
            Assert.Equal("**alter** Text", world.FieldStateRow().Values.Text(TextColumns.Markdown));

            // With an answer the same call works.
            world.Platform.FailWhen = null;
            TestJson result = Run(world);
            Assert.Equal(1, result["emptied"].AsInt());
            Assert.Equal(3, result["deleted"].AsInt());
        }

        [Fact]
        public void a_call_that_fails_in_the_middle_of_a_phase_leaves_state_and_cursor_as_they_were()
        {
            var world = new TextWorld();
            DeadUsageRows(world, 120);
            for (int index = 0; index < 4; index++)
            {
                world.OldRequest(TextWorld.Other, world.Now.AddMinutes(-1));
            }

            // The first call works: forty of the usage rows, the requests, and a cursor.
            TestJson first = Run(world);
            Assert.Equal("running", first["state"].AsString());
            Assert.Equal(44, first["deleted"].AsInt());
            string cursor = State(world)["cursors"]["usage"].AsString();
            world.Platform.Advance(TimeSpan.FromSeconds(10));
            string before = world.Platform.Fingerprint();
            string state = Lock(world).Values.Text(TextColumns.Data);

            // The second fails at the thirtieth row it deletes.
            int deletes = 0;
            world.Platform.FailWhen = call => call.StartsWith("rows.delete usage", StringComparison.Ordinal) && ++deletes == 30;
            FakeRequestError error = world.Refused(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
            Assert.Equal(TextErrors.Internal, error.PluginCode);
            Assert.Equal(30, deletes);

            // Nothing of it stays: not the 29 deletes, not the lock write, not a moved cursor.
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Equal(state, Lock(world).Values.Text(TextColumns.Data));
            Assert.Equal(cursor, State(world)["cursors"]["usage"].AsString());

            // The next call begins at the same place and gets through. It is not held back by
            // the gap either: the failed call left no trace of having been there.
            world.Platform.FailWhen = null;
            TestJson third = Run(world);
            Assert.Equal("finished", third["state"].AsString());
            Assert.Equal(80, third["deleted"].AsInt());
            Assert.Contains("rows.query by key range u|% after cursor order=KeyAscending top=5000", world.Platform.AllCalls);

            // A conflict at a row is the other code, with the same effect: none.
            var conflict = new TextWorld();
            DeadUsageRows(conflict, 3);
            bool removed = false;
            conflict.Platform.BeforeCall = call =>
            {
                if (!removed && call.StartsWith("rows.delete usage", StringComparison.Ordinal))
                {
                    removed = true;
                    conflict.Platform.RemoveRow(conflict.Platform.RowByKey(call.Substring("rows.delete usage ".Length)).Id);
                }
            };
            Assert.Equal(
                TextErrors.ConcurrentUpdate,
                conflict.Refused(TextWorld.Caller, conflict.Request(RequestKinds.CleanupRun)).PluginCode);
            Assert.Null(Lock(conflict));
        }

        [Fact]
        public void if_the_first_call_fails_every_time_there_is_no_lock_row_and_the_administration_learns_it()
        {
            var world = new TextWorld(enabled: false);
            DateTime created = world.Now.AddDays(-1);
            world.Settings("{\"enabled\":true}", 1, createdOn: created);
            world.OldRequest(TextWorld.Other, world.Now);
            world.Platform.FailWhen = call => call.StartsWith("rows.create maintenance", StringComparison.Ordinal);

            Func<Guid, TestJson> cleanup = user =>
                world.Send(user, world.ColumnRequest(RequestKinds.SettingsRead)).Result["cleanup"];
            for (int attempt = 0; attempt < 3; attempt++)
            {
                FakeRequestError error = world.Refused(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
                Assert.Equal(TextErrors.Internal, error.PluginCode);
                Assert.Null(Lock(world));
                world.Platform.Advance(TimeSpan.FromHours(1));
            }

            // Everybody: there has been no run, and one is due.
            TestJson user1 = cleanup(TextWorld.Caller);
            Assert.True(user1["lastRunOn"].IsNull);
            Assert.True(user1["due"].AsBool());
            Assert.False(user1.Has("overdue"));

            // The administration: not overdue while the settings row is younger than seven days.
            Assert.Equal(7, TextLimits.CleanupOverdueDays);
            Assert.False(cleanup(TextWorld.Admin)["overdue"].AsBool());
            world.Platform.Now = created.AddDays(7).AddSeconds(-1);
            Assert.False(cleanup(TextWorld.Admin)["overdue"].AsBool());
            world.Platform.Now = created.AddDays(7);
            Assert.True(cleanup(TextWorld.Admin)["overdue"].AsBool());
            Assert.True(cleanup(TextWorld.Admin)["lastRunOn"].IsNull);

            // Everything else keeps working meanwhile.
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
        }

        // ---- due and overdue -------------------------------------------------------------------

        [Fact]
        public void overdue_follows_the_last_finished_run_and_without_one_the_age_of_the_settings_row()
        {
            TestJson rule = TestData.Contract["cleanup"]["overdue"];
            Assert.Equal("cleanupOverdueDays", rule["after"].AsString());
            Assert.Equal("lastFinishedOn", rule["since"].AsString());
            Assert.Equal("settingsRowCreatedOn", rule["withoutFinishedRun"].AsString());
            Assert.False(TextContractTests.Flag(rule["withoutSettingsRow"]));

            Func<TextWorld, bool> overdue = world =>
                world.Send(TextWorld.Admin, world.ColumnRequest(RequestKinds.SettingsRead)).Result["cleanup"]["overdue"].AsBool();

            // With a finished run only its age counts, however old the settings row is.
            foreach (bool oldSettings in new[] { true, false })
            {
                var world = new TextWorld(enabled: false);
                world.Settings("{\"enabled\":true}", 1, createdOn: oldSettings ? world.Now.AddDays(-400) : world.Now.AddHours(-1));
                DateTime ended = world.Now;
                FakeRow lockRow = LockRow(world, ended, false, ended, ended);
                foreach (int direction in new[] { 1, -1 })
                {
                    // Seven days after it, and seven days before it once the clock was set back.
                    world.Platform.Now = ended.AddSeconds(direction * ((7 * 24 * 60 * 60) - 1));
                    Assert.False(overdue(world));
                    world.Platform.Now = ended.AddDays(direction * 7);
                    Assert.True(overdue(world));
                }

                world.Platform.Now = ended;
                world.Platform.RemoveRow(lockRow.Id);
                LockRow(world, world.Now.AddDays(-30), true, world.Now.AddMinutes(-1), world.Now.AddDays(-2), "{\"request\":\"\"}");
                Assert.False(overdue(world));
            }

            // Without a finished run: the settings row of the asked column, created seven days ago.
            var open = new TextWorld(enabled: false);
            open.Settings("{\"enabled\":false}", 1, createdOn: open.Now.AddDays(-7).AddSeconds(1));
            LockRow(open, open.Now.AddDays(-30), true, open.Now.AddDays(-30), null, "{\"usage\":\"\"}");
            Assert.False(overdue(open));
            open.Platform.Advance(TimeSpan.FromSeconds(1));
            Assert.True(overdue(open));

            // Without a settings row it is never overdue; a planted one is none.
            var without = new TextWorld(enabled: false);
            Assert.False(overdue(without));
            without.Settings("{\"enabled\":true}", 1, owner: TextWorld.Caller, createdOn: without.Now.AddDays(-400));
            Assert.False(overdue(without));

            // The answer is about the column that was asked.
            var two = new TextWorld(enabled: false);
            two.Settings("{\"enabled\":true}", 1, createdOn: two.Now.AddDays(-400));
            two.Account.AddColumn("notes");
            RowValues other = two.ColumnRequest(RequestKinds.SettingsRead).Set(TextColumns.SourceField, "notes");
            Assert.False(two.Send(TextWorld.Admin, other).Result["cleanup"]["overdue"].AsBool());
            Assert.True(overdue(two));
        }

        [Fact]
        public void due_means_no_run_yet_an_open_run_or_the_last_one_began_a_day_from_now()
        {
            Func<TextWorld, TestJson> cleanup = world =>
                world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).Result["cleanup"];
            Assert.Equal(24, TextLimits.CleanupDueHours);

            var none = new TextWorld();
            Assert.True(cleanup(none)["due"].AsBool());
            Assert.True(cleanup(none)["lastRunOn"].IsNull);

            var finished = new TextWorld();
            DateTime began = finished.Now;
            LockRow(finished, began, false, began, began);
            foreach (int direction in new[] { 1, -1 })
            {
                // Also a day before it: the clock was set back, and if nothing were due until
                // it has caught up, no control would send a clean-up in the meantime.
                finished.Platform.Now = began.AddSeconds(direction * ((24 * 60 * 60) - 1));
                Assert.False(cleanup(finished)["due"].AsBool());
                Assert.Equal(Stamp(began), cleanup(finished)["lastRunOn"].AsString());
                finished.Platform.Now = began.AddHours(direction * 24);
                Assert.True(cleanup(finished)["due"].AsBool());
            }

            // And the clean-up a control then sends does work.
            Assert.Equal("finished", Run(finished)["state"].AsString());
            Assert.False(cleanup(finished)["due"].AsBool());
            Assert.Equal(Stamp(finished.Now), cleanup(finished)["lastRunOn"].AsString());

            var open = new TextWorld();
            LockRow(open, open.Now.AddMinutes(-1), true, open.Now.AddMinutes(-1), null, "{\"draft\":\"\"}");
            Assert.True(cleanup(open)["due"].AsBool());
            Assert.Equal(Stamp(open.Now.AddMinutes(-1)), cleanup(open)["lastRunOn"].AsString());
        }

        // ---- rows that are not the plug-in's ------------------------------------------------------

        [Fact]
        public void planted_rows_are_deleted_although_they_have_not_expired()
        {
            var world = new TextWorld();
            FakeRow usage = world.Usage(TextWorld.Caller, 5, owner: TextWorld.Caller);
            FakeRow draft = world.Draft(TextWorld.Caller, "a", "a", owner: TextWorld.Caller);
            FakeRow unbound = world.UnboundDraft(TextWorld.Caller, "a", "a", owner: TextWorld.Caller);
            FakeRow fieldState = world.FieldState("x", TextWorld.Plain, 3, owner: TextWorld.Caller);
            FakeRow other = world.FieldState("y", "y", 1, owner: TextWorld.Other, recordId: OtherRecord);
            other.Values[TextColumns.Markdown] = null;
            FakeRow mention = world.Mention(TextWorld.Other, owner: TextWorld.Caller);

            TestJson result = Run(world, TextWorld.Other);
            Assert.Equal("finished", result["state"].AsString());
            Assert.Equal(6, result["deleted"].AsInt());
            Assert.Equal(0, result["emptied"].AsInt());
            foreach (FakeRow row in new[] { usage, draft, unbound, fieldState, other, mention })
            {
                Assert.Null(world.Platform.Row(row.Id));
            }

            // A planted settings row is not the clean-up's to delete: no phase covers `s|`.
            var settings = new TextWorld(enabled: false);
            FakeRow planted = settings.Settings("{\"enabled\":true}", 1, owner: TextWorld.Caller);
            Run(settings);
            Assert.NotNull(settings.Platform.Row(planted.Id));
            var ranges = new List<string>();
            foreach (TestJson phase in TestData.InstalledContract["cleanup"]["phases"].Items)
            {
                ranges.AddRange(phase["keyPrefixes"].Strings());
            }

            Assert.Equal(new[] { "u", "f", "d", "dn", "m", "r" }, ranges);
        }

        [Fact]
        public void planted_rows_under_a_key_with_capital_letters_are_deleted_too()
        {
            // While the plug-in was switched off, somebody created rows under keys it never
            // writes. The database finds them under the search for the small letters.
            Func<Guid, bool, TextWorld> start = (owner, expired) =>
            {
                var world = new TextWorld();
                foreach (KeyValuePair<string, int> row in new Dictionary<string, int>
                {
                    [TextKeys.Usage(TextWorld.Id(TextWorld.Caller), world.Now)] = RowKinds.Usage,
                    [TextKeys.FieldState(TextWorld.Table, TextWorld.RecordId, TextWorld.Field)] = RowKinds.Fieldstate,
                    [TextKeys.Draft(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(TextWorld.Caller))] = RowKinds.Draft,
                    [TextKeys.UnboundDraft(TextWorld.Id(TextWorld.Caller), TextWorld.Table, TextWorld.DraftId, TextWorld.Field)] = RowKinds.Draft,
                    [TextKeys.Mention(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(TextWorld.Other), 1)] = RowKinds.Mention,
                    ["r|" + TextWorld.RecordId] = RowKinds.Request,
                })
                {
                    world.Platform.AddRow(
                        row.Value,
                        row.Key.ToUpperInvariant(),
                        owner,
                        new RowValues()
                            .Set(TextColumns.Markdown, "x")
                            .Set(TextColumns.ExpiresOn, world.Now.AddMinutes(expired ? -1 : 5)));
                }

                return world;
            };
            Func<TextWorld, int> left = world =>
            {
                int rows = 0;
                foreach (FakeRow row in world.Platform.Rows)
                {
                    rows += row.Key != null && row.Key[0] >= 'A' && row.Key[0] <= 'Z' ? 1 : 0;
                }

                return rows;
            };

            TextWorld planted = start(TextWorld.Caller, true);
            Assert.Equal(6, left(planted));
            TestJson result = Run(planted, TextWorld.Other);
            Assert.Equal("finished", result["state"].AsString());
            Assert.Equal(6, result["deleted"].AsInt());
            Assert.Equal(0, result["emptied"].AsInt());
            Assert.Equal(0, left(planted));

            // Those of a service range go at once; the one that looks like a request, like
            // every request row, when it has expired.
            TextWorld alive = start(TextWorld.Caller, false);
            Assert.Equal(5, Run(alive, TextWorld.Other)["deleted"].AsInt());
            Assert.Equal(1, left(alive));

            // A row of SYSTEM under such a key is not one the plug-in has written. It is
            // none of the clean-up's business.
            TextWorld genuine = start(FakePlatform.SystemUserId, true);
            Assert.Equal(0, Run(genuine)["deleted"].AsInt());
            Assert.Equal(6, left(genuine));
        }

        [Fact]
        public void a_cursor_at_a_key_with_capital_letters_stays_in_its_key_range()
        {
            var world = new TextWorld();
            LockRow(world, world.Now.AddMinutes(-5), true, world.Now.AddMinutes(-1), null, "{\"draft\":\"DN|A\"}");
            LiveDrafts(world, 1);
            Assert.Equal("finished", Run(world)["state"].AsString());
            Assert.Contains(world.Platform.AllCalls, call => call.StartsWith("rows.query by key range dn|% after cursor", StringComparison.Ordinal));
            Assert.DoesNotContain(world.Platform.AllCalls, call => call.StartsWith("rows.query by key range d|%", StringComparison.Ordinal));
        }

        [Fact]
        public void the_phases_run_in_the_order_in_which_every_request_writes()
        {
            var world = new TextWorld();
            DeadUsageRows(world, 2);
            world.FieldState("alt", "ein alter Text", 2, staleSince: world.Now.AddDays(-8));
            world.Draft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.UnboundDraft(TextWorld.Other, "a", "a", savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.Mention(TextWorld.Other, requestedOn: world.Now.AddDays(-2), inApp: ChannelStatuses.Pending);
            world.OldRequest(TextWorld.Other, world.Now);
            Run(world);

            var kinds = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("rows.delete", StringComparison.Ordinal)
                    || call.StartsWith("rows.update", StringComparison.Ordinal)
                    || call.StartsWith("rows.create", StringComparison.Ordinal))
                {
                    string kind = call.Split(' ')[1];
                    if (kinds.Count == 0 || kinds[kinds.Count - 1] != kind)
                    {
                        kinds.Add(kind);
                    }
                }
            }

            // The lock first; the write of the state at the end is a second write to the row this call holds.
            Assert.Equal(new[] { "maintenance", "usage", "fieldstate", "draft", "mention", "request", "maintenance" }, kinds);
            Assert.Equal(TestData.Contract["serviceRows"]["writeOrder"].Strings(), TextRules.WriteOrder);
        }
    }
}
