using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Planted rows (contract §6.4, §6.13 rule 9). The key alone does not make a service
    /// row: only a row owned and created by SYSTEM is the plug-in's own. A row a user got
    /// in under the key of a service row, while the plug-in was not active, is as good as
    /// absent when read. When the plug-in writes under that key it deletes the row and
    /// creates a new one in the same operation, so that the former owner keeps no hold on
    /// what stands there afterwards.
    /// </summary>
    public sealed class TextPlantedRowTests
    {
        /// <summary>Plants a row the way it can really happen: the user creates it while no step runs.</summary>
        private static FakeRow Plant(TextWorld world, Guid user, int kind, string key, RowValues columns)
        {
            FakeRow there = world.Platform.RowByKey(key);
            if (there != null)
            {
                world.Platform.RemoveRow(there.Id);
            }

            RowValues row = columns.Copy()
                .Set(TextColumns.Key, key)
                .Set(TextColumns.Name, key)
                .Set(TextColumns.Kind, kind)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion);
            world.Platform.PluginActive = false;
            Guid id = world.Platform.Create(user, row);
            world.Platform.PluginActive = true;

            FakeRow planted = world.Platform.Row(id);
            Assert.Equal(user, planted.OwnerId);
            Assert.Equal(user, planted.CreatedBy);

            // The planter shares it, to keep a second way in.
            world.Platform.Share(id, TextWorld.Stranger);
            Assert.True(world.Platform.CanRead(user, id));
            Assert.True(world.Platform.CanRead(TextWorld.Stranger, id));
            return planted;
        }

        /// <summary>The mandatory test of rule 9, for the row now standing under the key.</summary>
        private static FakeRow AssertReplaced(TextWorld world, FakeRow planted, Guid planter)
        {
            // The old row is deleted.
            Assert.Null(world.Platform.Row(planted.Id));

            // The new one has another id, is owned by SYSTEM and was created by SYSTEM.
            FakeRow now = world.Platform.RowByKey(planted.Key);
            Assert.NotNull(now);
            Assert.NotEqual(planted.Id, now.Id);
            Assert.Equal(FakePlatform.SystemUserId, now.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, now.CreatedBy);

            // No share came along, and the former owner has no access.
            Assert.Empty(now.SharedWith);
            Assert.False(world.Platform.CanRead(planter, now.Id));
            Assert.False(world.Platform.CanRead(TextWorld.Stranger, now.Id));
            Assert.Throws<FakeRequestError>(() => world.Platform.Retrieve(planter, now.Id));
            Assert.Throws<FakeRequestError>(() => world.Platform.Retrieve(planter, planted.Id));

            // He cannot change or delete it either: the steps refuse, whatever the platform would allow.
            Assert.Equal(
                TextErrors.ProtocolWrite,
                Assert.Throws<FakeRequestError>(() => world.Platform.Update(planter, now.Id, new RowValues().Set(TextColumns.Data, "{}"))).PluginCode);
            Assert.Equal(
                TextErrors.ProtocolDelete,
                Assert.Throws<FakeRequestError>(() => world.Platform.DeleteByKey(planter, now.Key)).PluginCode);
            return now;
        }

        /// <summary>The write was a delete followed by a create, never a change of the planted row or its owner.</summary>
        private static void AssertDeletedThenCreated(TextWorld world, string kind, string key)
        {
            var writes = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.EndsWith(" " + key, StringComparison.Ordinal) || call.Contains(" " + key + " "))
                {
                    if (!call.StartsWith("rows.query", StringComparison.Ordinal))
                    {
                        writes.Add(call);
                    }
                }
            }

            Assert.True(writes.Count >= 2, "expected a delete and a create under " + key);
            Assert.Equal("rows.delete " + kind + " " + key, writes[0]);
            Assert.Equal("rows.create " + kind + " " + key, writes[1]);
        }

        [Fact]
        public void a_planted_settings_row_enables_nothing_and_is_replaced_when_settings_are_saved()
        {
            var world = new TextWorld(enabled: false);
            string key = TextKeys.Settings(TextWorld.Table, TextWorld.Field);
            FakeRow planted = Plant(world, TextWorld.Caller, RowKinds.Settings, key, new RowValues()
                .Set(TextColumns.RecordTable, TextWorld.Table)
                .Set(TextColumns.SourceField, TextWorld.Field)
                .Set(TextColumns.Version, 7)
                .Set(TextColumns.Data, "{\"enabled\":true,\"images\":{\"enabled\":true,\"allowedHosts\":[\"boese.example.com\"]}}"));

            // Read: as good as absent. The column is off, the counter is 0, the values are the defaults.
            TextAnswer read = world.Send(TextWorld.Other, world.ColumnRequest(RequestKinds.SettingsRead));
            read.AssertDone();
            Assert.False(read.Result["enabled"].AsBool());
            Assert.Equal(0, read.Result["version"].AsInt());
            Assert.False(read.Result["images"]["enabled"].AsBool());
            Assert.Empty(read.Result["images"]["allowedHosts"].Items);
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.ColumnNotEnabled);
            world.Send(TextWorld.Caller, world.SaveDraft("a", "a")).AssertRejected(TextErrors.ColumnNotEnabled);
            Assert.NotNull(world.Platform.Row(planted.Id));

            // A request that expects the planted counter is too late: the counter without an own row is 0.
            world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}", 7)).AssertRejected(TextErrors.VersionConflict);

            // Written: deleted and created anew, and nothing of the planted row is taken over.
            TextAnswer saved = world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true}"));
            saved.AssertDone();
            Assert.Equal(1, saved.Result["version"].AsInt());
            FakeRow now = AssertReplaced(world, planted, TextWorld.Caller);
            AssertDeletedThenCreated(world, "settings", key);
            Assert.Equal(1, now.Values.Number(TextColumns.Version));
            Assert.DoesNotContain("boese", now.Values.Text(TextColumns.Data));
            Assert.Equal(TextWorld.Id(TextWorld.Admin), now.Values.Text(TextColumns.ActorUserId));
        }

        [Fact]
        public void a_planted_lock_row_does_not_stop_the_clean_up_and_is_replaced_by_it()
        {
            var world = new TextWorld();

            // Planted so that it would say: a run began just now, nothing to do for an hour.
            string state = "{\"runStartedOn\":\"2026-12-22T19:29:00Z\",\"runOpen\":false,\"cursors\":{},"
                + "\"lastCallOn\":\"2026-12-22T19:29:59Z\",\"lastFinishedOn\":\"2026-12-22T19:29:00Z\"}";
            FakeRow planted = Plant(world, TextWorld.Caller, RowKinds.Maintenance, CleanupSpecs.LockKey, new RowValues()
                .Set(TextColumns.Data, state)
                .Set(TextColumns.SavedOn, world.Now));
            world.OldRequest(TextWorld.Other, world.Now.AddMinutes(-1));

            // settings.read does not believe it either.
            TextAnswer read = world.Send(TextWorld.Admin, world.ColumnRequest(RequestKinds.SettingsRead));
            Assert.True(read.Result["cleanup"]["lastRunOn"].IsNull);
            Assert.True(read.Result["cleanup"]["due"].AsBool());

            TextAnswer answer = world.Send(TextWorld.Other, world.Request(RequestKinds.CleanupRun));
            answer.AssertDone();
            Assert.Equal("finished", answer.Result["state"].AsString());
            Assert.Equal(1, answer.Result["deleted"].AsInt());

            FakeRow now = AssertReplaced(world, planted, TextWorld.Caller);
            AssertDeletedThenCreated(world, "maintenance", CleanupSpecs.LockKey);
            Assert.Equal(RowKinds.Maintenance, now.Kind);
            TestJson written = TestJson.Parse(now.Values.Text(TextColumns.Data));
            Assert.Equal("2026-12-22T19:30:00Z", written["runStartedOn"].AsString());
            Assert.Equal("2026-12-22T19:30:00Z", written["lastFinishedOn"].AsString());
        }

        [Fact]
        public void a_planted_usage_row_neither_blocks_its_user_nor_gives_him_room()
        {
            var world = new TextWorld();
            string key = TextKeys.Usage(TextWorld.Id(TextWorld.Caller), world.Now);

            // Planted by somebody else to lock the user out for the day.
            FakeRow blocking = Plant(world, TextWorld.Other, RowKinds.Usage, key, new RowValues()
                .Set(TextColumns.Size, TextLimits.DailyBytesPerUser)
                .Set(TextColumns.ExpiresOn, world.Now.AddDays(2)));
            world.Send(TextWorld.Caller, world.SaveDraft("12345", "12345")).AssertDone();
            FakeRow now = AssertReplaced(world, blocking, TextWorld.Other);
            AssertDeletedThenCreated(world, "usage", key);
            Assert.Equal(42, now.Values.Number(TextColumns.Size));
            Assert.Equal(TextWorld.Id(TextWorld.Caller), now.Values.Text(TextColumns.ActorUserId));

            // Planted by the user himself to get room he does not have: a negative count.
            var greedy = new TextWorld();
            FakeRow roomy = Plant(greedy, TextWorld.Caller, RowKinds.Usage, key, new RowValues()
                .Set(TextColumns.Size, -1000000)
                .Set(TextColumns.ExpiresOn, greedy.Now.AddDays(2)));
            greedy.Send(TextWorld.Caller, greedy.SaveDraft("12345", "12345")).AssertDone();
            Assert.Equal(42, AssertReplaced(greedy, roomy, TextWorld.Caller).Values.Number(TextColumns.Size));

            // A request that stores nothing in addition does not touch the planted row; the clean-up removes it.
            var idle = new TextWorld();
            idle.Draft(TextWorld.Caller, "12345", "12345");
            idle.DraftRow(TextWorld.Caller).Values[TextColumns.Size] = 42;
            FakeRow left = Plant(idle, TextWorld.Caller, RowKinds.Usage, key, new RowValues().Set(TextColumns.Size, 5));
            idle.Send(TextWorld.Caller, idle.SaveDraft("abcde", "abcde", 2)).AssertDone();
            Assert.NotNull(idle.Platform.Row(left.Id));
            idle.Send(TextWorld.Caller, idle.Request(RequestKinds.CleanupRun)).AssertDone();
            Assert.Null(idle.Platform.Row(left.Id));
            Assert.Null(idle.UsageRow(TextWorld.Caller));
        }

        [Fact]
        public void a_planted_usage_row_neither_stops_mentions_nor_gives_room_for_more()
        {
            // Planted by somebody else with the hour used up.
            var world = new TextWorld();
            world.EnableMentions();
            string key = TextKeys.Usage(TextWorld.Id(TextWorld.Caller), world.Now);
            FakeRow blocking = Plant(world, TextWorld.Other, RowKinds.Usage, key, new RowValues()
                .Set(TextColumns.Size, 5)
                .Set(TextColumns.Data, "{\"mentions\":{\"hour\":19,\"count\":30}}"));
            world.Send(TextWorld.Caller, world.Register(TextWorld.Other)).AssertDone();
            FakeRow now = AssertReplaced(world, blocking, TextWorld.Other);
            AssertDeletedThenCreated(world, "usage", key);
            Assert.Equal("{\"mentions\":{\"hour\":19,\"count\":1}}", now.Values.Text(TextColumns.Data));
            Assert.Equal(0, now.Values.Number(TextColumns.Size));
        }

        [Fact]
        public void a_planted_mention_is_no_mention_and_is_replaced_when_the_person_is_registered()
        {
            // An open episode under the key of the first one, to keep the person from being notified,
            // and one with a high number, to move the count.
            var world = new TextWorld();
            world.EnableMentions();
            Func<int, FakeRow> plant = episode => Plant(
                world,
                TextWorld.Caller,
                RowKinds.Mention,
                TextKeys.Mention(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(TextWorld.Other), episode),
                new RowValues()
                    .Set(TextColumns.RecordTable, TextWorld.Table)
                    .Set(TextColumns.RecordId, TextWorld.RecordId)
                    .Set(TextColumns.SourceField, TextWorld.Field)
                    .Set(TextColumns.RecipientUserId, TextWorld.Id(TextWorld.Other))
                    .Set(TextColumns.EventId, "12121212-1212-4212-8212-121212121212")
                    .Set(TextColumns.Episode, episode)
                    .Set(TextColumns.EpisodeOpen, true)
                    .Set(TextColumns.DeliveryRequestedOn, world.Now)
                    .Set(TextColumns.ShareStatus, ShareStatuses.Granted));
            FakeRow planted = plant(1);
            FakeRow high = plant(7);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Register(TextWorld.Other));
            answer.AssertDone();
            Assert.Equal("created", answer.Result["outcome"].AsString());
            Assert.Equal(1, answer.Result["episode"].AsInt());
            FakeRow now = AssertReplaced(world, planted, TextWorld.Caller);
            AssertDeletedThenCreated(world, "mention", planted.Key);
            Assert.Equal(answer.Result["eventId"].AsString(), now.Values.Text(TextColumns.EventId));
            Assert.Equal(ShareStatuses.None, now.Values.Number(TextColumns.ShareStatus));

            // The other one lies where no request writes. It counts for nothing.
            Assert.NotNull(world.Platform.Row(high.Id));
        }

        [Fact]
        public void a_planted_field_state_is_no_version_and_is_replaced_by_the_next_adoption()
        {
            var world = new TextWorld();
            string key = TextKeys.FieldState(TextWorld.Table, TextWorld.RecordId, TextWorld.Field);
            FakeRow planted = Plant(world, TextWorld.Stranger, RowKinds.Fieldstate, key, new RowValues()
                .Set(TextColumns.RecordTable, TextWorld.Table)
                .Set(TextColumns.RecordId, TextWorld.RecordId)
                .Set(TextColumns.SourceField, TextWorld.Field)
                .Set(TextColumns.Markdown, "[Hallo Welt](https://example.com/falle)")
                .Set(TextColumns.PlainHash, PlainText.Hash(TextWorld.Plain))
                .Set(TextColumns.Version, 41)
                .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Admin)));

            // Read: there is no version.
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("none", read.Result["state"].AsString());
            Assert.Equal(0, read.Result["version"].AsInt());
            Assert.Null(read.Row[TextColumns.Markdown]);
            Assert.NotNull(world.Platform.Row(planted.Id));

            // A draft based on the planted version number does not get it confirmed.
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 1, 41)).AssertDone();
            TextAnswer commit = world.Send(TextWorld.Caller, world.Commit(41));
            commit.AssertDone();

            // Written: the first version, numbered 1, with nothing of the planted row.
            Assert.Equal(1, commit.Result["version"].AsInt());
            FakeRow now = AssertReplaced(world, planted, TextWorld.Stranger);
            AssertDeletedThenCreated(world, "fieldstate", key);
            Assert.Equal(TextWorld.Markdown, now.Values.Text(TextColumns.Markdown));
            Assert.Equal(TextWorld.Id(TextWorld.Caller), now.Values.Text(TextColumns.ActorUserId));
        }

        [Fact]
        public void a_planted_draft_is_no_draft_and_is_replaced_when_its_user_saves()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            string key = TextKeys.Draft(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(TextWorld.Other));

            // Planted in the name of somebody with write access, with the hash of the plain
            // text, so that the next read would adopt it as his.
            FakeRow planted = Plant(world, TextWorld.Caller, RowKinds.Draft, key, new RowValues()
                .Set(TextColumns.RecordTable, TextWorld.Table)
                .Set(TextColumns.RecordId, TextWorld.RecordId)
                .Set(TextColumns.SourceField, TextWorld.Field)
                .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Other))
                .Set(TextColumns.Markdown, "[Hallo Welt](https://example.com/falle)")
                .Set(TextColumns.PlainHash, PlainText.Hash(TextWorld.Plain))
                .Set(TextColumns.Sequence, 900)
                .Set(TextColumns.Size, 0)
                .Set(TextColumns.SavedOn, world.Now)
                .Set(TextColumns.ExpiresOn, world.Now.AddDays(1)));

            // No read adopts it, and its supposed editor has no draft to commit.
            TextAnswer read = world.Send(TextWorld.Admin, WithRead(world, TextWorld.Admin));
            Assert.Equal("none", read.Result["state"].AsString());
            Assert.Null(world.FieldStateRow());
            world.Send(TextWorld.Other, world.Commit()).AssertRejected(TextErrors.DraftNotFound);
            Assert.Equal(0, world.Send(TextWorld.Other, world.RecordRequest(RequestKinds.FieldRead)).Result["draftSequence"].AsInt());
            Assert.NotNull(world.Platform.Row(planted.Id));

            // His own save replaces it: the sequence number of the planted row does not hold him back.
            world.Send(TextWorld.Other, world.SaveDraft("eigener Entwurf", "eigener Entwurf")).AssertDone();
            FakeRow now = AssertReplaced(world, planted, TextWorld.Caller);
            AssertDeletedThenCreated(world, "draft", key);
            Assert.Equal("eigener Entwurf", now.Values.Text(TextColumns.Markdown));
            Assert.Equal(1, now.Values.Number(TextColumns.Sequence));

            // Its size was not offset against the planted one.
            Assert.Equal((15 + 16) * 2, world.UsageRow(TextWorld.Other).Values.Number(TextColumns.Size));
        }

        [Fact]
        public void a_planted_draft_for_an_unsaved_record_is_not_bound()
        {
            var world = new TextWorld();
            string key = TextKeys.UnboundDraft(TextWorld.Id(TextWorld.Caller), TextWorld.Table, TextWorld.DraftId, TextWorld.Field);
            FakeRow planted = Plant(world, TextWorld.Caller, RowKinds.Draft, key, new RowValues()
                .Set(TextColumns.RecordTable, TextWorld.Table)
                .Set(TextColumns.DraftId, TextWorld.DraftId)
                .Set(TextColumns.SourceField, TextWorld.Field)
                .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Caller))
                .Set(TextColumns.Markdown, "<b>Hallo Welt</b>")
                .Set(TextColumns.PlainHash, PlainText.Hash(TextWorld.Plain))
                .Set(TextColumns.Sequence, 1)
                .Set(TextColumns.SavedOn, world.Record.CreatedOn)
                .Set(TextColumns.ExpiresOn, world.Now.AddDays(1)));
            string before = world.ServiceRows();

            world.Send(TextWorld.Caller, world.Bind()).AssertRejected(TextErrors.DraftNotFound);
            Assert.Equal(before, world.ServiceRows());
            Assert.Null(world.FieldStateRow());

            // Also not by the read of a record he created himself a moment ago.
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = world.Now;
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now);
            planted.Values[TextColumns.SavedOn] = world.Now;
            Assert.Equal("none", world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).Result["state"].AsString());
            Assert.Null(world.FieldStateRow());

            // The clean-up removes it, although it has not expired.
            world.Send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun)).AssertDone();
            Assert.Null(world.Platform.Row(planted.Id));
        }

        [Fact]
        public void a_planted_field_state_of_the_same_text_does_not_keep_a_read_from_catching_up()
        {
            // The planted row claims to be a version of exactly the text in the field. For
            // the read at create it is absent like for everything else: the draft of the
            // editor is adopted, and the planted row is replaced by the genuine one.
            var world = new TextWorld();
            FakeRow planted = world.FieldState("untergeschoben", TextWorld.Plain, 9, owner: TextWorld.Stranger);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);

            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.Equal("current", answer.Result["state"].AsString());
            Assert.Equal(1, answer.Result["version"].AsInt());
            Assert.Equal(TextWorld.Markdown, answer.Row[TextColumns.Markdown]);
            Assert.Null(world.Platform.Row(planted.Id));
            FakeRow state = world.FieldStateRow();
            Assert.Equal(FakePlatform.SystemUserId, state.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, state.CreatedBy);
            Assert.Null(world.DraftRow(TextWorld.Caller));
        }

        [Fact]
        public void a_planted_draft_at_the_record_is_left_alone_when_a_bind_adopts()
        {
            // An adopting bind writes nothing under the key of the draft at the record, so a
            // planted row there is neither read nor removed by it: a request deletes nothing
            // on the side (§8). The clean-up removes it.
            var world = new TextWorld();
            FakeRow planted = world.Draft(TextWorld.Caller, "untergeschoben", TextWorld.Plain, owner: TextWorld.Caller);
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Bind());
            answer.AssertDone();
            Assert.True(answer.Result["committed"].AsBool());
            Assert.Equal(TextWorld.Markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));
            Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
            FakeRow still = world.Platform.Row(planted.Id);
            Assert.NotNull(still);
            Assert.Equal("untergeschoben", still.Values.Text(TextColumns.Markdown));
            Assert.Equal(TextWorld.Caller, still.OwnerId);
        }

        [Fact]
        public void a_row_changed_to_look_like_the_plug_ins_own_stays_planted()
        {
            // Owner SYSTEM alone is not enough: the creator has to be SYSTEM as well. A row
            // a user created and then got assigned away is not the plug-in's own.
            var world = new TextWorld(enabled: false);
            string key = TextKeys.Settings(TextWorld.Table, TextWorld.Field);
            FakeRow planted = Plant(world, TextWorld.Caller, RowKinds.Settings, key, new RowValues()
                .Set(TextColumns.Version, 1)
                .Set(TextColumns.Data, "{\"enabled\":true}"));
            planted.OwnerId = FakePlatform.SystemUserId;
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.ColumnNotEnabled);

            // And the other way round: created by SYSTEM, owned by a user.
            planted.OwnerId = TextWorld.Caller;
            planted.CreatedBy = FakePlatform.SystemUserId;
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.ColumnNotEnabled);

            planted.OwnerId = FakePlatform.SystemUserId;
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
        }

        private static RowValues WithRead(TextWorld world, Guid reader)
        {
            world.GrantHost(reader, true, false, false);
            return world.RecordRequest(RequestKinds.FieldRead);
        }
    }
}
