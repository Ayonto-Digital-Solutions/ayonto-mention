using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Requests that meet (contract §6.10). Two requests at once are modelled by placing
    /// the second in the middle of the first: it runs as a transaction of its own, sees
    /// what is committed, and is committed before the first goes on.
    /// </summary>
    public sealed class TextConcurrencyTests
    {
        /// <summary>Runs `second` once, right before the first service call of the plug-in that begins with `at`.</summary>
        private static Func<bool> Meanwhile(TextWorld world, string at, Action second)
        {
            bool ran = false;
            world.Platform.BeforeCall = call =>
            {
                if (!ran && call.StartsWith(at, StringComparison.Ordinal))
                {
                    ran = true;
                    second();
                }
            };
            return () => ran;
        }

        // ---- sequence numbers: two sessions of one user ------------------------------------

        [Fact]
        public void two_sessions_of_one_user_are_kept_apart_by_the_sequence_number()
        {
            // The user is changing the text in two windows; the form is not saved yet.
            const string Typed = "Neuer Text";
            var world = new TextWorld();

            // Session A saves. Session B opens the same field, learns the number and counts on.
            world.Send(TextWorld.Caller, world.SaveDraft("von A", Typed, 1)).AssertDone();
            Assert.Equal(1, world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).Result["draftSequence"].AsInt());
            world.Send(TextWorld.Caller, world.SaveDraft("von B", Typed, 2)).AssertDone();

            // A does not know and sends its next save under the number B has used.
            string before = world.ServiceRows();
            TextAnswer late = world.Send(TextWorld.Caller, world.SaveDraft("von A, zweites", Typed, 2));
            late.AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal(2, late.Result["sequence"].AsInt());

            // An older save of A that was delayed on the way.
            world.Send(TextWorld.Caller, world.SaveDraft("von A, verspätet", Typed, 1)).AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal(before, world.ServiceRows());
            Assert.Equal("von B", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // The form is saved. A commits the save it means: number 1. Another one is
            // stored, so nothing is adopted.
            world.SaveHost(Typed, TextWorld.Caller, world.Now);
            TextAnswer commit = world.Send(TextWorld.Caller, world.Commit(sequence: 1));
            commit.AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal(2, commit.Result["sequence"].AsInt());
            Assert.Null(world.FieldStateRow());

            // B commits its own.
            world.Send(TextWorld.Caller, world.Commit(sequence: 2)).AssertDone();
            Assert.Equal("von B", world.FieldStateRow().Values.Text(TextColumns.Markdown));

            // The controls count on after an adoption.
            world.Send(TextWorld.Caller, world.SaveDraft("weiter", "Noch ein Text", 3, 1)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("zu spät", "Noch ein Text", 3, 1)).AssertRejected(TextErrors.DraftOutdated);
        }

        [Fact]
        public void two_sessions_of_one_user_that_save_at_the_same_moment_do_not_mix()
        {
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.SaveDraft("erster Stand, lang genug", TextWorld.Plain, 1)).AssertDone();
            int usage = world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size).Value;

            // A saves a longer draft under number 2. Before A writes the draft row, B saves
            // a shorter one under number 3 (it stores nothing in addition and waits for nobody).
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, "rows.update draft", () =>
                second = world.Send(TextWorld.Caller, world.SaveDraft("B", TextWorld.Plain, 3)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.SaveDraft("zweiter Stand, noch ein gutes Stück länger", TextWorld.Plain, 2));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            second.AssertDone();
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);

            // Everything A did is rolled back, also what it had counted.
            Assert.Equal("B", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
            Assert.Equal(3, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Sequence));
            Assert.Equal(usage, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));

            // A repeats once and meets the new state.
            TextAnswer again = world.Send(TextWorld.Caller, world.SaveDraft("zweiter Stand, noch ein gutes Stück länger", TextWorld.Plain, 2));
            again.AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal(3, again.Result["sequence"].AsInt());
        }

        // ---- row version: the loser of a race at a service row ------------------------------

        [Fact]
        public void a_save_that_adopts_what_it_replaces_and_the_commit_of_another_editor_meet_and_one_repeats()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.FieldState("Fassung 5", TextWorld.Plain, 5);
            world.Draft(TextWorld.Caller, "**A**", TextWorld.Plain, baseVersion: 5);
            world.Draft(TextWorld.Other, "*B*", TextWorld.Plain, baseVersion: 5);

            // A types on, and its save has decided to adopt. Before it writes, B commits.
            TextAnswer winner = null;
            Func<bool> ran = Meanwhile(world, "rows.update fieldstate", () => winner = world.Send(TextWorld.Other, world.Commit(5)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.SaveDraft("**A** weiter", "A weiter", 2, 5));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            winner.AssertDone();
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.Equal("**A**", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
            Assert.Null(world.UsageRow(TextWorld.Caller));

            // The control repeats once. Now the version is B's: the draft is saved and nothing adopted.
            world.Send(TextWorld.Caller, world.SaveDraft("**A** weiter", "A weiter", 2, 5)).AssertDone();
            Assert.Equal("**A** weiter", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
            Assert.Equal("*B*", world.FieldStateRow().Values.Text(TextColumns.Markdown));
            Assert.Equal(6, world.FieldStateRow().Values.Number(TextColumns.Version));
        }

        [Fact]
        public void a_save_that_adopts_what_it_replaces_and_the_late_commit_of_the_same_draft_adopt_it_once()
        {
            // The commit of the draft is on its way when the user types on (another window,
            // or an answer that did not come in time). Whichever is first, there is one version.
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, "**A**", TextWorld.Plain);
            TextAnswer commit = null;
            Func<bool> ran = Meanwhile(world, "rows.create fieldstate", () => commit = world.Send(TextWorld.Caller, world.Commit(sequence: 1)));
            Assert.Equal(
                TextErrors.ConcurrentUpdate,
                world.Refused(TextWorld.Caller, world.SaveDraft("**A** weiter", "A weiter", 2)).PluginCode);
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            commit.AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("**A** weiter", "A weiter", 2)).AssertDone();
            Assert.Equal("**A**", world.FieldStateRow().Values.Text(TextColumns.Markdown));
            Assert.Equal(1, world.FieldStateRow().Values.Number(TextColumns.Version));

            // And the other way round: the commit comes after the save.
            var after = new TextWorld();
            after.Draft(TextWorld.Caller, "**A**", TextWorld.Plain);
            after.Send(TextWorld.Caller, after.SaveDraft("**A** weiter", "A weiter", 2)).AssertDone();
            after.Send(TextWorld.Caller, after.Commit(sequence: 1)).AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal("**A**", after.FieldStateRow().Values.Text(TextColumns.Markdown));
            Assert.Equal(1, after.FieldStateRow().Values.Number(TextColumns.Version));
        }

        [Fact]
        public void two_editors_commit_at_once_one_loses_at_the_row_version_and_then_at_the_version()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.FieldState("Fassung 5", TextWorld.Plain, 5);
            world.Draft(TextWorld.Caller, "**A**", TextWorld.Plain, baseVersion: 5);
            world.Draft(TextWorld.Other, "*B*", TextWorld.Plain, baseVersion: 5);

            // A has read field state and draft and decided. Before it writes, B commits.
            TextAnswer winner = null;
            Func<bool> ran = Meanwhile(world, "rows.update fieldstate", () => winner = world.Send(TextWorld.Other, world.Commit(5)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.Commit(5));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            winner.AssertDone();
            Assert.Equal(6, winner.Result["version"].AsInt());

            // The loser: the row changed since it was read. An exception, no row, no effect.
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.Equal(TextProtocolException.Describe(TextErrors.ConcurrentUpdate), loser.PluginDetail);
            FakeRow state = world.FieldStateRow();
            Assert.Equal("*B*", state.Values.Text(TextColumns.Markdown));
            Assert.Equal(6, state.Values.Number(TextColumns.Version));
            Assert.Equal(TextWorld.Id(TextWorld.Other), state.Values.Text(TextColumns.ActorUserId));
            Assert.NotNull(world.DraftRow(TextWorld.Caller));
            Assert.Null(world.DraftRow(TextWorld.Other));

            // The control repeats once and meets the new state: now it is the conflict of versions.
            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.Commit(5)).AssertRejected(TextErrors.VersionConflict);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void a_draft_saved_again_while_its_commit_runs_is_not_deleted_unseen()
        {
            // Session one commits: it has read the draft and written the version. Before it
            // deletes the draft, session two of the same user saves the draft again.
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, sequence: 1);
            TextAnswer later = null;
            Func<bool> ran = Meanwhile(world, "rows.delete draft", () => later = world.Send(TextWorld.Caller, world.SaveDraft("*neuer*", TextWorld.Plain, 2)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.Commit());
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            later.AssertDone();

            // The delete checks the row version like every change of a service row (§6.4).
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.Null(world.FieldStateRow());
            FakeRow draft = world.DraftRow(TextWorld.Caller);
            Assert.Equal("*neuer*", draft.Values.Text(TextColumns.Markdown));
            Assert.Equal(2, draft.Values.Number(TextColumns.Sequence));
        }

        [Fact]
        public void a_read_that_catches_up_and_the_commit_of_the_editor_meet_and_one_repeats()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, false, false);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);

            // Both want to create the first version. The alternate key lets one through.
            TextAnswer read = null;
            Func<bool> ran = Meanwhile(world, "rows.create fieldstate", () =>
                read = world.Send(TextWorld.Other, world.RecordRequest(RequestKinds.FieldRead)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.Commit());
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            read.AssertDone();
            Assert.Equal("current", read.Result["state"].AsString());
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);

            // There is one version, made once, and no draft.
            FakeRow state = world.FieldStateRow();
            Assert.Equal(1, state.Values.Number(TextColumns.Version));
            Assert.Equal(TextWorld.Markdown, state.Values.Text(TextColumns.Markdown));
            Assert.Equal(TextWorld.Id(TextWorld.Caller), state.Values.Text(TextColumns.ActorUserId));
            Assert.Null(world.DraftRow(TextWorld.Caller));

            // The repeat of the commit finds its draft adopted.
            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.DraftNotFound);
            Assert.Equal(1, world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).Result["version"].AsInt());

            // The other way round: the read loses, and its one repeat reads the version.
            var other = new TextWorld();
            other.GrantHost(TextWorld.Other, true, false, false);
            other.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            Meanwhile(other, "rows.create fieldstate", () => other.Send(TextWorld.Caller, other.Commit()).AssertDone());
            FakeRequestError readLost = other.Refused(TextWorld.Other, other.RecordRequest(RequestKinds.FieldRead));
            other.Platform.BeforeCall = null;
            Assert.Equal(TextErrors.ConcurrentUpdate, readLost.PluginCode);
            Assert.Equal("current", other.Send(TextWorld.Other, other.RecordRequest(RequestKinds.FieldRead)).Result["state"].AsString());
        }

        [Fact]
        public void two_administrators_save_at_once_and_the_later_one_does_not_overwrite_unseen()
        {
            var world = new TextWorld();
            var second = new Guid("66666666-6666-4666-8666-666666666666");
            world.Platform.AddUser(second, admin: true);

            Func<bool> ran = Meanwhile(world, "rows.update settings", () =>
                world.Send(second, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":9}}", 1)).AssertDone());
            FakeRequestError loser = world.Refused(TextWorld.Admin, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":3}}", 1));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);

            // The repeat with the version it had seen: now it is told.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":3}}", 1))
                .AssertRejected(TextErrors.VersionConflict);
            TextAnswer read = world.Send(TextWorld.Admin, world.ColumnRequest(RequestKinds.SettingsRead));
            Assert.Equal(2, read.Result["version"].AsInt());
            Assert.Equal(9, read.Result["mentions"]["graceSeconds"].AsInt());

            // Two that create the first settings row of a column at once.
            var empty = new TextWorld(enabled: false);
            empty.Platform.AddUser(second, admin: true);
            Meanwhile(empty, "rows.create settings", () => empty.Send(second, empty.SaveSettings("{\"enabled\":true}")).AssertDone());
            Assert.Equal(
                TextErrors.ConcurrentUpdate,
                empty.Refused(TextWorld.Admin, empty.SaveSettings("{\"enabled\":false}")).PluginCode);
            empty.Platform.BeforeCall = null;
            Assert.True(empty.Send(TextWorld.Caller, empty.ColumnRequest(RequestKinds.SettingsRead)).Result["enabled"].AsBool());
        }

        // ---- the usage row: queued, not rejected --------------------------------------------

        private static TextWorld ThreeFields(out string[] fields)
        {
            var world = new TextWorld();
            fields = new[] { TextWorld.Field, "notes", "remarks" };
            foreach (string field in fields)
            {
                if (field == TextWorld.Field)
                {
                    continue;
                }

                world.Account.AddColumn(field);
                world.Record.Text[field] = "Text in " + field;
                world.Platform.AddRow(
                    RowKinds.Settings,
                    TextKeys.Settings(TextWorld.Table, field),
                    FakePlatform.SystemUserId,
                    new RowValues()
                        .Set(TextColumns.RecordTable, TextWorld.Table)
                        .Set(TextColumns.SourceField, field)
                        .Set(TextColumns.Version, 1)
                        .Set(TextColumns.Data, "{\"enabled\":true}"));
            }

            return world;
        }

        [Fact]
        public void three_saves_of_one_user_on_three_fields_are_queued_and_none_is_rejected()
        {
            string[] fields;
            TextWorld world = ThreeFields(out fields);
            world.Usage(TextWorld.Caller, 1000);
            string[] markdown = { new string('a', 100), new string('b', 200), new string('c', 300) };
            Func<int, RowValues> save = index => world.SaveDraft(markdown[index], TextWorld.Plain)
                .Set(TextColumns.SourceField, fields[index]);

            // The first has found the usage row and is about to write it: that write is the
            // lock. The other two get there first and run through.
            var others = new List<TextAnswer>();
            Func<bool> ran = Meanwhile(world, "rows.update usage", () =>
            {
                others.Add(world.Send(TextWorld.Caller, save(1)));
                others.Add(world.Send(TextWorld.Caller, save(2)));
            });
            TextAnswer first = world.Send(TextWorld.Caller, save(0));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            first.AssertDone();
            others[0].AssertDone();
            others[1].AssertDone();

            // The usage is what all three stored: the first read the count only after its lock.
            int stored = 0;
            for (int index = 0; index < fields.Length; index++)
            {
                FakeRow draft = world.Platform.RowByKey(
                    TextKeys.Draft(TextWorld.Table, TextWorld.RecordId, fields[index], TextWorld.Id(TextWorld.Caller)));
                Assert.Equal(markdown[index], draft.Values.Text(TextColumns.Markdown));
                Assert.Equal((markdown[index].Length + 16) * 2, draft.Values.Number(TextColumns.Size));
                stored += draft.Values.Number(TextColumns.Size).Value;
            }

            Assert.Equal(1000 + stored, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
        }

        [Fact]
        public void the_first_two_saves_of_a_day_race_for_the_usage_row_and_one_repeats()
        {
            string[] fields;
            TextWorld world = ThreeFields(out fields);
            Assert.Null(world.UsageRow(TextWorld.Caller));

            // Both find no usage row and create it; the alternate key lets one through.
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, "rows.create usage", () =>
                second = world.Send(TextWorld.Caller, world.SaveDraft("zweites Feld", TextWorld.Plain).Set(TextColumns.SourceField, fields[1])));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.SaveDraft("erstes Feld", TextWorld.Plain));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            second.AssertDone();
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.Null(world.DraftRow(TextWorld.Caller));
            Assert.Equal((12 + 16) * 2, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));

            // The one repeat finds the row and is queued behind it from now on.
            world.Send(TextWorld.Caller, world.SaveDraft("erstes Feld", TextWorld.Plain)).AssertDone();
            Assert.Equal(((12 + 16) * 2) + ((11 + 16) * 2), world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
        }

        [Fact]
        public void the_limit_of_the_day_holds_for_saves_that_arrive_together()
        {
            string[] fields;
            TextWorld world = ThreeFields(out fields);

            // Room for one of the two, not for both.
            int size = (100 + 16) * 2;
            world.Usage(TextWorld.Caller, TextLimits.DailyBytesPerUser - size - 10);
            TextAnswer second = null;
            Meanwhile(world, "rows.update usage", () =>
                second = world.Send(TextWorld.Caller, world.SaveDraft(new string('b', 100), TextWorld.Plain).Set(TextColumns.SourceField, fields[1])));
            TextAnswer first = world.Send(TextWorld.Caller, world.SaveDraft(new string('a', 100), TextWorld.Plain));
            world.Platform.BeforeCall = null;

            second.AssertDone();
            first.AssertRejected(TextErrors.LimitDailyBytes);
            Assert.Equal(TextLimits.DailyBytesPerUser - 10, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Null(world.DraftRow(TextWorld.Caller));
        }

        // ---- the clean-up runs beside everything ---------------------------------------------

        [Theory]
        [InlineData(0)]
        [InlineData(1)]
        [InlineData(9)]
        public void two_calls_of_the_clean_up_at_once_do_the_work_once(int secondsLater)
        {
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun)).AssertDone();
            world.Platform.Advance(TimeSpan.FromHours(2));
            for (int index = 0; index < 5; index++)
            {
                world.OldRequest(TextWorld.Stranger, world.Now.AddMinutes(-5));
            }

            // The first has read the state without the lock and is about to take it. The
            // second takes it first, works and writes the state. It read the clock after the
            // first, so the first finds times that lie ahead of its own.
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, "rows.update maintenance", () =>
            {
                world.Platform.Advance(TimeSpan.FromSeconds(secondsLater));
                second = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            });
            TextAnswer first = world.Send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            second.AssertDone();
            Assert.Equal("finished", second.Result["state"].AsString());
            Assert.True(second.Result["deleted"].AsInt() >= 5);

            // The first waited at the lock, read the state under it and found the work done.
            first.AssertDone();
            Assert.Equal("skipped", first.Result["state"].AsString());
            Assert.Equal(0, first.Result["deleted"].AsInt());
            Assert.Equal(0, first.Result["emptied"].AsInt());

            // Its lock write is all it left: the state is the one the second wrote.
            TestJson state = TestJson.Parse(world.Platform.RowByKey(CleanupSpecs.LockKey).Values.Text(TextColumns.Data));
            Assert.False(state["runOpen"].AsBool());
            Assert.Equal("2026-12-22T21:30:0" + secondsLater + "Z", state["lastFinishedOn"].AsString());
            Assert.Equal("2026-12-22T21:30:0" + secondsLater + "Z", state["runStartedOn"].AsString());
        }

        [Fact]
        public void two_first_calls_of_the_clean_up_race_for_the_lock_row()
        {
            var world = new TextWorld();
            world.OldRequest(TextWorld.Stranger, world.Now.AddMinutes(-5));
            Assert.Null(world.Platform.RowByKey(CleanupSpecs.LockKey));

            TextAnswer second = null;
            Meanwhile(world, "rows.create maintenance", () => second = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun)));
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
            world.Platform.BeforeCall = null;

            second.AssertDone();
            Assert.Equal(1, second.Result["deleted"].AsInt());
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.NotNull(world.Platform.RowByKey(CleanupSpecs.LockKey));
        }

        [Fact]
        public void the_clean_up_and_a_save_do_not_stand_in_each_others_way()
        {
            // The clean-up deletes a dead draft while its user saves a new one under the same key.
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, "alt", "alt", sequence: 9, savedOn: world.Now.AddDays(-2), expiresOn: world.Now.AddMinutes(-1));
            FakeRow dead = world.DraftRow(TextWorld.Caller);

            // The save has read the dead row and is about to overwrite it. The clean-up deletes it first.
            Func<bool> ran = Meanwhile(world, "rows.update draft", () =>
                world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun)).AssertDone());
            FakeRequestError loser = world.Refused(TextWorld.Caller, world.SaveDraft("neu", "neu"));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, loser.PluginCode);
            Assert.Null(world.Platform.Row(dead.Id));

            // The one repeat creates the draft anew.
            world.Send(TextWorld.Caller, world.SaveDraft("neu", "neu")).AssertDone();
            Assert.Equal("neu", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
        }

        // ---- the clean-up and a version that becomes valid while it works -------------------------

        private const string SecondRecord = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

        /// <summary>
        /// Runs a clean-up over a version that has been stale for eight days, and does
        /// something else once it has reached the named call. A second stale version of
        /// another record follows it, so that the test sees whether the call goes on.
        /// </summary>
        private static TextWorld CleanUpWhile(string at, Action<TextWorld> meanwhile, out TestJson result)
        {
            var world = new TextWorld();
            world.SaveHost("zweiter Text", TextWorld.Admin, world.Now.AddDays(-8));
            world.FieldState("**erster** Text", "erster Text", 4, staleSince: world.Now.AddDays(-8));
            world.Account.AddRecord(new Guid(SecondRecord), TextWorld.Field, "anders", TextWorld.Admin, world.Now.AddDays(-9));
            world.FieldState("**noch** eine", "noch eine", 2, staleSince: world.Now.AddDays(-8), recordId: SecondRecord);

            Func<bool> ran = Meanwhile(world, at, () => meanwhile(world));
            TextAnswer answer = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            world.Platform.BeforeCall = null;
            Assert.True(ran(), "the clean-up never came to " + at);
            answer.AssertDone();
            Assert.Equal("finished", answer.Result["state"].AsString());
            result = answer.Result;

            // The version nobody touched is emptied as always.
            FakeRow second = world.Platform.RowByKey(TextKeys.FieldState(TextWorld.Table, SecondRecord, TextWorld.Field));
            Assert.False(second.Values.Has(TextColumns.Markdown));
            Assert.Equal(3, second.Values.Number(TextColumns.Version));
            return world;
        }

        private static void SaveAndCommit(TextWorld world, string markdown, string plain)
        {
            world.SaveHost(plain, TextWorld.Caller, world.Now);
            world.Send(TextWorld.Caller, world.SaveDraft(markdown, plain, 1, 4)).AssertDone();
            world.Send(TextWorld.Caller, world.Commit(4)).AssertDone();
        }

        [Fact]
        public void the_clean_up_does_not_empty_a_version_that_was_adopted_after_it_read_the_host_record()
        {
            // The clean-up has read the host record with the second text and decided. Before
            // it reads the version again, somebody saves a third text and adopts its version.
            TestJson result;
            TextWorld world = CleanUpWhile(
                "rows.query by key " + TextKeys.FieldState(TextWorld.Table, TextWorld.RecordId, TextWorld.Field),
                meanwhile => SaveAndCommit(meanwhile, "**dritter** Text", "dritter Text"),
                out result);

            Assert.Equal(1, result["emptied"].AsInt());
            Assert.Equal(0, result["deleted"].AsInt());
            FakeRow kept = world.FieldStateRow();
            Assert.Equal("**dritter** Text", kept.Values.Text(TextColumns.Markdown));
            Assert.Equal(5, kept.Values.Number(TextColumns.Version));
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("current", read.Result["state"].AsString());
        }

        [Fact]
        public void the_clean_up_does_not_empty_a_new_version_whose_seven_days_have_only_begun()
        {
            // The version is adopted after the clean-up's search, and the host text changes
            // once more before the clean-up reads it. The new version does not fit, but it
            // has been stale for no time at all.
            TestJson result;
            TextWorld world = CleanUpWhile(
                "hosts.query " + TextWorld.Table + " by primary key as system",
                meanwhile =>
                {
                    SaveAndCommit(meanwhile, "**dritter** Text", "dritter Text");
                    meanwhile.SaveHost("vierter Text", TextWorld.Admin, meanwhile.Now);
                },
                out result);

            Assert.Equal(1, result["emptied"].AsInt());
            FakeRow kept = world.FieldStateRow();
            Assert.Equal("**dritter** Text", kept.Values.Text(TextColumns.Markdown));
            Assert.Equal(5, kept.Values.Number(TextColumns.Version));
        }

        [Fact]
        public void the_clean_up_goes_on_if_a_version_is_gone_or_replaced_when_it_comes_to_it()
        {
            string key = TextKeys.FieldState(TextWorld.Table, TextWorld.RecordId, TextWorld.Field);
            TestJson result;
            TextWorld gone = CleanUpWhile(
                "rows.query by key " + key,
                meanwhile => meanwhile.Platform.RemoveRow(meanwhile.FieldStateRow().Id),
                out result);
            Assert.Equal(1, result["emptied"].AsInt());
            Assert.Null(gone.FieldStateRow());

            // Another row lies under the key: planted, or the plug-in's own and new.
            foreach (Guid owner in new[] { TextWorld.Stranger, FakePlatform.SystemUserId })
            {
                TextWorld replaced = CleanUpWhile(
                    "rows.query by key " + key,
                    meanwhile =>
                    {
                        meanwhile.Platform.RemoveRow(meanwhile.FieldStateRow().Id);
                        meanwhile.FieldState("**neue** Zeile", "neue Zeile", 1, owner: owner);
                    },
                    out result);
                Assert.Equal(1, result["emptied"].AsInt());
                Assert.Equal(0, result["deleted"].AsInt());
                Assert.Equal("**neue** Zeile", replaced.FieldStateRow().Values.Text(TextColumns.Markdown));
            }
        }

        [Fact]
        public void a_version_the_clean_up_leaves_alone_takes_nothing_of_its_share_of_changes()
        {
            // One version more than the phase may change in a call, and one of them changes
            // while the clean-up is at it: the others all fit into the call.
            var world = new TextWorld();
            int share = TextLimits.CleanupRowsPerCall / CleanupSpecs.Phases.Count;
            for (int index = 0; index <= share; index++)
            {
                world.FieldState(
                    "x",
                    "x",
                    1,
                    staleSince: world.Now.AddDays(-8),
                    recordId: "c2000000-0000-4000-8000-" + index.ToString("x12", System.Globalization.CultureInfo.InvariantCulture));
            }

            string key = TextKeys.FieldState(TextWorld.Table, "c2000000-0000-4000-8000-000000000000", TextWorld.Field);
            Func<bool> ran = Meanwhile(
                world,
                "rows.query by key " + key,
                () => world.Platform.RemoveRow(world.Platform.RowByKey(key).Id));
            TextAnswer answer = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(share, answer.Result["emptied"].AsInt());
            Assert.Equal("finished", answer.Result["state"].AsString());
        }

        [Fact]
        public void a_version_of_a_column_without_support_that_changes_meanwhile_is_left_for_the_next_run()
        {
            var world = new TextWorld();
            world.FieldState(TextWorld.Markdown, TextWorld.Plain, 4);
            world.Account.Columns[TextWorld.Field].Secured = true;
            FakeRow state = world.FieldStateRow();
            Func<bool> ran = Meanwhile(world, "rows.query by key " + state.Key, () =>
            {
                world.Platform.RemoveRow(state.Id);
                world.FieldState("**andere** Welt", TextWorld.Plain, 5);
            });
            TextAnswer first = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(0, first.Result["emptied"].AsInt());
            Assert.True(world.FieldStateRow().Values.Has(TextColumns.Markdown));

            world.Platform.Advance(TimeSpan.FromMinutes(TextLimits.CleanupIntervalMinutes));
            TextAnswer second = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            Assert.Equal(1, second.Result["emptied"].AsInt());
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.Markdown));
        }
    }
}
