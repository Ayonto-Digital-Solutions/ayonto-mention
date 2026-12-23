using System;
using System.Collections.Generic;
using System.Globalization;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The adoption rule (contract §6.6) and the four ways that apply it: `draft.commit`,
    /// `draft.bind`, `draft.save` for the draft it replaces (§6.8.3) and the late adoption
    /// of `field.read` (§6.9). There is one rule, and every branch of it is walked here on
    /// each way that can reach it.
    /// </summary>
    public sealed class TextAdoptionTests
    {
        private static readonly TimeSpan Grace = TimeSpan.FromSeconds(TextLimits.AdoptionGraceSeconds);

        private static void AssertAdopted(TextWorld world, Guid editor, string markdown, string plain, int version)
        {
            FakeRow state = world.FieldStateRow();
            Assert.NotNull(state);
            Assert.Equal(FakePlatform.SystemUserId, state.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, state.CreatedBy);
            Assert.Equal(markdown, state.Values.Text(TextColumns.Markdown));
            Assert.Equal(PlainText.Hash(plain), state.Values.Text(TextColumns.PlainHash));
            Assert.Equal(version, state.Values.Number(TextColumns.Version));
            Assert.Equal(TextRules.RulesVersion, state.Values.Number(TextColumns.RulesVersion));
            Assert.Equal(TextWorld.Id(editor), state.Values.Text(TextColumns.ActorUserId));
            Assert.Equal("{\"directory\":[]}", state.Values.Text(TextColumns.Data));
            Assert.Equal(world.Now, state.Values.Time(TextColumns.SavedOn));
            Assert.False(state.Values.Has(TextColumns.StaleSince));
            Assert.Equal(TextWorld.Table, state.Values.Text(TextColumns.RecordTable));
            Assert.Equal(TextWorld.RecordId, state.Values.Text(TextColumns.RecordId));
            Assert.Equal(TextWorld.Field, state.Values.Text(TextColumns.SourceField));
            Assert.False(state.Values.Has(TextColumns.ExpiresOn));
        }

        // ---- draft.commit ----------------------------------------------------------------

        [Fact]
        public void alternative_a_an_editor_with_write_access_adopts_and_the_draft_is_gone()
        {
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, sequence: 3);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Commit(sequence: 3));
            answer.AssertDone();
            Assert.Equal(1, answer.Result["version"].AsInt());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            Assert.Null(world.DraftRow(TextWorld.Caller));

            // First the field state, then the draft (§6.10): the model checks the order of
            // every request, and here it is also read off the calls.
            var writes = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("rows.create", StringComparison.Ordinal)
                    || call.StartsWith("rows.update", StringComparison.Ordinal)
                    || call.StartsWith("rows.delete", StringComparison.Ordinal))
                {
                    writes.Add(call.Substring(0, call.IndexOf(' ', 12)));
                }
            }

            Assert.Equal(new[] { "rows.create fieldstate", "rows.delete draft" }, writes);
        }

        // ---- draft.save: the draft it replaces ---------------------------------------------

        private const string Typed = "Hallo Welt mehr";
        private const string TypedMarkdown = "**Hallo** Welt *mehr*";

        /// <summary>
        /// The user has saved the form, and the draft of that text still lies there because
        /// no `draft.commit` came in time. Version 5 belongs to the text before.
        /// </summary>
        private static TextWorld SavedAndNotCommitted(int? baseVersion = 5)
        {
            var world = new TextWorld();
            world.FieldState("Fassung 5", "der Text davor", 5);
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now.AddSeconds(-2));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, sequence: 3, baseVersion: baseVersion);
            return world;
        }

        [Fact]
        public void save_the_draft_of_the_saved_text_becomes_the_version_before_it_is_replaced()
        {
            var world = SavedAndNotCommitted();
            Guid draft = world.DraftRow(TextWorld.Caller).Id;

            Guid id = world.Platform.Create(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 4, 5));
            var writes = new List<string>();
            foreach (string call in world.Platform.LastCalls)
            {
                if (!call.StartsWith("rows.query", StringComparison.Ordinal) && call.StartsWith("rows.", StringComparison.Ordinal))
                {
                    writes.Add(call.Substring(0, call.IndexOf(' ', 12)));
                }
            }

            // Usage, field state, draft (§6.10), and nothing is deleted in between.
            Assert.Equal(
                new[] { "rows.create usage", "rows.update usage", "rows.update fieldstate", "rows.update draft" },
                writes);
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 6);

            // The new draft lies in the row of the old one, on the version the request named.
            FakeRow row = world.DraftRow(TextWorld.Caller);
            Assert.Equal(draft, row.Id);
            Assert.Equal(TypedMarkdown, row.Values.Text(TextColumns.Markdown));
            Assert.Equal(PlainText.Hash(Typed), row.Values.Text(TextColumns.PlainHash));
            Assert.Equal(4, row.Values.Number(TextColumns.Sequence));
            Assert.Equal(5, row.Values.Number(TextColumns.Version));

            // The answer is the one of every other save: it does not tell of the adoption.
            var answer = new TextAnswer(id, world.Platform.Retrieve(TextWorld.Caller, id));
            answer.AssertDone();
            Assert.Equal(
                "{\"matchesStored\":false,\"expiresOn\":\"2026-12-23T19:30:00Z\",\"sequence\":4}",
                answer.ResultText);
        }

        [Fact]
        public void save_the_first_version_of_a_field_arises_the_same_way()
        {
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Send(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 2)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            Assert.Equal(TypedMarkdown, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void save_a_formatting_that_was_not_committed_yet_becomes_the_next_version_of_the_same_text()
        {
            var world = new TextWorld();
            world.FieldState("Fassung 5", TextWorld.Plain, 5);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 5);
            world.Send(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 2, 5)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 6);
        }

        [Fact]
        public void save_adopts_nothing_where_the_rule_or_the_new_draft_says_no()
        {
            Action<string, TextWorld, string, bool> stays = (what, world, plain, readsTheFieldState) =>
            {
                FakeRow state = world.FieldStateRow();
                string version = state.Version;
                world.Platform.Create(TextWorld.Caller, world.SaveDraft("neu", plain, 9, 5));
                Assert.True(version == world.FieldStateRow().Version, what + ": the field state was written");
                Assert.True(world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown) == "neu", what + ": the draft was not saved");
                bool read = false;
                foreach (string call in world.Platform.LastCalls)
                {
                    read |= call.StartsWith("rows.query by key f|", StringComparison.Ordinal);
                }

                Assert.True(read == readsTheFieldState, what + (read ? ": the field state was read" : ": the field state was not read"));
            };

            // The new draft fits as well: `draft.commit` follows and takes the newer one.
            stays("the new one fits", SavedAndNotCommitted(), TextWorld.Plain, false);

            // The old one stands for a text the column does not hold.
            var typing = SavedAndNotCommitted();
            typing.SaveHost("der Text davor", TextWorld.Caller, typing.Now.AddMinutes(-5));
            stays("the old one does not fit", typing, Typed, false);

            // Somebody else has adopted a version of the same text in the meantime.
            var overtaken = new TextWorld();
            overtaken.FieldState("*Hallo* Welt", TextWorld.Plain, 6, actor: TextWorld.Other);
            overtaken.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 5);
            stays("the version is not current", overtaken, Typed, true);

            // Above the limit there is no Markdown.
            string longText = new string('x', TextLimits.MarkdownMaxLength + 1);
            var tooLong = SavedAndNotCommitted();
            tooLong.SaveHost(longText, TextWorld.Caller, tooLong.Now);
            tooLong.DraftRow(TextWorld.Caller).Values[TextColumns.PlainHash] = PlainText.Hash(longText);
            stays("the plain text is too long", tooLong, Typed, false);

            // A dead draft and a planted one are none.
            var dead = SavedAndNotCommitted();
            dead.DraftRow(TextWorld.Caller).Values[TextColumns.ExpiresOn] = dead.Now;
            stays("the old one is dead", dead, Typed, false);
            var planted = new TextWorld();
            planted.FieldState("Fassung 5", "der Text davor", 5);
            planted.Draft(TextWorld.Caller, "<script>", TextWorld.Plain, owner: TextWorld.Caller);
            stays("the old one is planted", planted, Typed, false);

            // The draft of somebody else is not this request's to adopt.
            var other = new TextWorld();
            other.FieldState("Fassung 5", "der Text davor", 5);
            other.Draft(TextWorld.Other, TextWorld.Markdown, TextWorld.Plain, baseVersion: 5);
            stays("the draft of somebody else", other, Typed, false);
            Assert.NotNull(other.DraftRow(TextWorld.Other));
        }

        [Fact]
        public void save_a_rejected_request_adopts_nothing()
        {
            Action<TextWorld, RowValues, string> rejected = (world, request, code) =>
            {
                string state = world.FieldStateRow().Version;
                string draft = world.DraftRow(TextWorld.Caller).Version;
                world.Send(TextWorld.Caller, request).AssertRejected(code);
                Assert.True(state == world.FieldStateRow().Version, code + ": the field state was written");
                Assert.True(draft == world.DraftRow(TextWorld.Caller).Version, code + ": the draft was written");
            };

            var outdated = SavedAndNotCommitted();
            rejected(outdated, outdated.SaveDraft(TypedMarkdown, Typed, 3, 5), TextErrors.DraftOutdated);

            var full = SavedAndNotCommitted();
            full.Usage(TextWorld.Caller, TextLimits.DailyBytesPerUser);
            rejected(full, full.SaveDraft(TypedMarkdown, Typed, 4, 5), TextErrors.LimitDailyBytes);

            var tooLong = SavedAndNotCommitted();
            string longText = new string('x', TextLimits.MarkdownMaxLength + 1);
            rejected(tooLong, tooLong.SaveDraft(longText, longText, 4, 5), TextErrors.MarkdownTooLong);

            // Who may no longer write cannot save, although (b) of the rule would hold for him.
            var readOnly = SavedAndNotCommitted();
            readOnly.GrantHost(TextWorld.Caller, true, false, false);
            rejected(readOnly, readOnly.SaveDraft(TypedMarkdown, Typed, 4, 5), TextErrors.HostNotWritable);
        }

        [Fact]
        public void save_asks_the_support_of_the_column_anew_before_it_adopts()
        {
            // The field was emptied and saved; the draft of the empty text still lies there.
            // The column is secured now, but the cache still says that it is supported. For
            // a user without the right to it the column looks empty in any case.
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).AssertDone();
            world.FieldState("**geschützt**", "geschützt", 5);
            world.Draft(TextWorld.Caller, null, string.Empty, baseVersion: 5);
            world.SaveHost(null, TextWorld.Caller, world.Now);
            world.Account.Columns[TextWorld.Field].Secured = true;
            string state = world.FieldStateRow().Version;

            // The save itself goes on as before, with the remembered answer.
            world.Send(TextWorld.Caller, world.SaveDraft("neu", "neu", 2, 5)).AssertDone();
            Assert.Equal(state, world.FieldStateRow().Version);
            Assert.Equal("neu", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void save_the_new_draft_is_adopted_later_although_it_names_the_version_before()
        {
            var world = SavedAndNotCommitted();
            world.Send(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 4, 5)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 6);

            // The form is saved with the new text: version 6 does not belong to it, so only the hash decides.
            world.SaveHost(Typed, TextWorld.Caller, world.Now);
            TextAnswer commit = world.Send(TextWorld.Caller, world.Commit(baseVersion: 5, sequence: 4));
            commit.AssertDone();
            Assert.Equal(7, commit.Result["version"].AsInt());
            AssertAdopted(world, TextWorld.Caller, TypedMarkdown, Typed, 7);
            Assert.Null(world.DraftRow(TextWorld.Caller));
        }

        [Fact]
        public void save_a_text_that_was_saved_again_and_again_leaves_a_version_each_time()
        {
            // The control never comes to commit: every save takes over the one before.
            var world = SavedAndNotCommitted();
            world.Send(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 4, 5)).AssertDone();
            world.SaveHost(Typed, TextWorld.Caller, world.Now);
            world.Send(TextWorld.Caller, world.SaveDraft("drei", "drei", 5, 5)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, TypedMarkdown, Typed, 7);
        }

        [Theory]
        [InlineData("*Hallo* Welt")]
        [InlineData(TextWorld.Markdown)]
        public void save_back_at_the_saved_text_the_commit_meets_the_version_of_the_adoption(string markdown)
        {
            var world = SavedAndNotCommitted();
            world.Send(TextWorld.Caller, world.SaveDraft(TypedMarkdown, Typed, 4, 5)).AssertDone();

            // The user takes back what he typed; the control still names version 5.
            TextAnswer back = world.Send(TextWorld.Caller, world.SaveDraft(markdown, TextWorld.Plain, 5, 5));
            back.AssertDone();
            Assert.True(back.Result["matchesStored"].AsBool());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 6);
            world.Send(TextWorld.Caller, world.Commit(baseVersion: 5, sequence: 5)).AssertRejected(TextErrors.VersionConflict);

            // The read that follows (§6.1) delivers the Markdown this session sent before, and
            // that is how it knows the version as its own.
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            read.AssertDone();
            Assert.Equal("current", read.Result["state"].AsString());
            Assert.Equal(6, read.Result["version"].AsInt());
            Assert.Equal(5, read.Result["draftSequence"].AsInt());
            Assert.Equal(TextWorld.Markdown, read.Row.Text(TextColumns.Markdown));

            // On that version it goes through.
            world.Send(TextWorld.Caller, world.SaveDraft(markdown, TextWorld.Plain, 6, 6)).AssertDone();
            world.Send(TextWorld.Caller, world.Commit(baseVersion: 6, sequence: 6)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, markdown, TextWorld.Plain, 7);
        }

        [Fact]
        public void save_a_draft_for_an_unsaved_record_is_replaced_as_before()
        {
            var world = new TextWorld();
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Send(TextWorld.Caller, world.SaveUnboundDraft(TypedMarkdown, Typed, sequence: 2)).AssertDone();
            Assert.Null(world.FieldStateRow());
            Assert.Equal(TypedMarkdown, world.UnboundDraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void an_adoption_replaces_a_field_state_of_another_text_whatever_version_the_draft_is_based_on()
        {
            var world = new TextWorld();
            world.FieldState("alt", "ein anderer Text", 5, staleSince: world.Now.AddDays(-1));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 2);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Commit(baseVersion: 2));
            answer.AssertDone();
            Assert.Equal(6, answer.Result["version"].AsInt());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 6);
        }

        [Theory]
        [InlineData(0, true)]
        [InlineData(-3600, true)]
        [InlineData(120, true)]
        [InlineData(121, false)]
        public void alternative_b_who_saved_last_adopts_within_the_grace_without_write_access(int savedAfterSeconds, bool adopted)
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, false);
            DateTime saved = world.Now.AddMinutes(-30);
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, saved);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: saved.AddSeconds(savedAfterSeconds), expiresOn: world.Now.AddHours(1));
            Assert.Equal(120, TextLimits.AdoptionGraceSeconds);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Commit());
            if (adopted)
            {
                answer.AssertDone();
                AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            }
            else
            {
                answer.AssertRejected(TextErrors.CommitDenied);
                Assert.Null(world.FieldStateRow());
                Assert.NotNull(world.DraftRow(TextWorld.Caller));
            }
        }

        [Fact]
        public void alternative_b_does_not_hold_for_somebody_who_did_not_save_last()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, false);
            world.SaveHost(TextWorld.Plain, TextWorld.Other, world.Now.AddSeconds(-5));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: world.Now.AddSeconds(-10));

            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.CommitDenied);
            Assert.Null(world.FieldStateRow());
        }

        [Theory]
        [InlineData(120, false, true)]
        [InlineData(121, false, false)]
        [InlineData(0, true, false)]
        public void alternative_c_the_creator_adopts_the_first_version_within_the_grace(int savedAfterSeconds, bool fieldStateThere, bool adopted)
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, true);
            DateTime created = world.Now.AddMinutes(-30);
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = created;
            world.SaveHost(TextWorld.Plain, TextWorld.Other, created.AddMinutes(5));
            if (fieldStateThere)
            {
                // Any field state ends alternative (c), also one of another text.
                world.FieldState(null, string.Empty, 1);
            }

            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created.AddSeconds(savedAfterSeconds), expiresOn: world.Now.AddHours(1));
            TextAnswer answer = world.Send(TextWorld.Caller, world.Commit());
            if (adopted)
            {
                answer.AssertDone();
                AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            }
            else
            {
                answer.AssertRejected(TextErrors.CommitDenied);
                Assert.NotNull(world.DraftRow(TextWorld.Caller));
            }
        }

        [Fact]
        public void alternative_c_does_not_hold_for_somebody_who_did_not_create_the_record()
        {
            // Everything of (c) but one thing: no version yet, a draft from the first two
            // minutes of the record, and an editor who did not create it.
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, true);
            DateTime created = world.Now.AddMinutes(-30);
            world.Record.CreatedBy = TextWorld.Other;
            world.Record.CreatedOn = created;
            world.SaveHost(TextWorld.Plain, TextWorld.Other, created.AddMinutes(5));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created.AddSeconds(10), expiresOn: world.Now.AddHours(1));

            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.CommitDenied);
            Assert.Null(world.FieldStateRow());
            Assert.NotNull(world.DraftRow(TextWorld.Caller));
        }

        [Fact]
        public void condition_three_the_later_of_two_editors_of_one_text_loses_and_learns_it()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.FieldState("Fassung 5", TextWorld.Plain, 5);
            world.Draft(TextWorld.Caller, "**A**", TextWorld.Plain, baseVersion: 5);
            world.Draft(TextWorld.Other, "*B*", TextWorld.Plain, baseVersion: 5);

            TextAnswer first = world.Send(TextWorld.Caller, world.Commit(baseVersion: 5));
            first.AssertDone();
            Assert.Equal(6, first.Result["version"].AsInt());

            string before = world.ServiceRows();
            world.Send(TextWorld.Other, world.Commit(baseVersion: 5)).AssertRejected(TextErrors.VersionConflict);
            Assert.Equal(before, world.ServiceRows());
            AssertAdopted(world, TextWorld.Caller, "**A**", TextWorld.Plain, 6);
            Assert.NotNull(world.DraftRow(TextWorld.Other));
        }

        [Fact]
        public void condition_three_a_draft_based_on_no_version_loses_against_a_field_state_of_the_text()
        {
            var world = new TextWorld();
            world.FieldState("Fassung 1", TextWorld.Plain, 1);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.VersionConflict);

            // The request has to mean the stored draft: another base version than the
            // draft's is the same code, before the hash is looked at.
            world.Record.Text[TextWorld.Field] = "neu";
            world.Send(TextWorld.Caller, world.Commit(baseVersion: 1)).AssertRejected(TextErrors.VersionConflict);
        }

        [Fact]
        public void condition_one_a_draft_of_a_text_that_is_gone_is_not_adopted()
        {
            var world = new TextWorld();
            world.FieldState("Fassung 5", TextWorld.Plain, 5);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 5);
            world.SaveHost("Jemand hat den Text ersetzt", TextWorld.Other, world.Now.AddSeconds(-30));

            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.Commit(baseVersion: 5)).AssertRejected(TextErrors.HashMismatch);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void line_ends_of_the_platform_do_not_keep_a_draft_from_fitting()
        {
            var world = new TextWorld();
            world.Record.Text[TextWorld.Field] = "Erste Zeile\r\nZweite Zeile\r\n";
            world.Draft(TextWorld.Caller, "Erste Zeile\n**Zweite** Zeile\n", "Erste Zeile\nZweite Zeile\n");
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            Assert.Equal("Erste Zeile\n**Zweite** Zeile\n", world.FieldStateRow().Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void the_precondition_above_the_length_limit_nothing_is_adopted_on_any_way()
        {
            string longText = new string('x', TextLimits.MarkdownMaxLength + 1);

            // draft.commit rejects.
            var commit = new TextWorld();
            commit.Record.Text[TextWorld.Field] = longText;
            commit.Draft(TextWorld.Caller, "x", longText);
            commit.Send(TextWorld.Caller, commit.Commit()).AssertRejected(TextErrors.MarkdownTooLong);
            Assert.Null(commit.FieldStateRow());

            // draft.bind binds without adopting.
            var bind = new TextWorld();
            bind.Record.Text[TextWorld.Field] = longText;
            bind.UnboundDraft(TextWorld.Caller, "x", longText);
            TextAnswer bound = bind.Send(TextWorld.Caller, bind.Bind());
            bound.AssertDone();
            Assert.True(bound.Result["bound"].AsBool());
            Assert.False(bound.Result["committed"].AsBool());
            Assert.Null(bind.FieldStateRow());
            Assert.NotNull(bind.DraftRow(TextWorld.Caller));
            Assert.Null(bind.UnboundDraftRow(TextWorld.Caller));

            // field.read catches nothing up.
            var read = new TextWorld();
            read.Record.Text[TextWorld.Field] = longText;
            read.Draft(TextWorld.Caller, "x", longText);
            TextAnswer answer = read.Send(TextWorld.Caller, read.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.Equal("oversize", answer.Result["state"].AsString());
            Assert.Null(read.FieldStateRow());
            Assert.NotNull(read.DraftRow(TextWorld.Caller));

            // Exactly at the limit all of it works.
            var atLimit = new TextWorld();
            string allowed = new string('x', TextLimits.MarkdownMaxLength);
            atLimit.Record.Text[TextWorld.Field] = allowed;
            atLimit.Draft(TextWorld.Caller, allowed, allowed);
            atLimit.Send(TextWorld.Caller, atLimit.Commit()).AssertDone();
        }

        [Fact]
        public void a_commit_has_to_mean_the_draft_that_is_stored()
        {
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, sequence: 4);

            // Another session saved in between: the sequence number is not the one meant.
            TextAnswer outdated = world.Send(TextWorld.Caller, world.Commit(sequence: 3));
            outdated.AssertRejected(TextErrors.DraftOutdated);
            Assert.Equal(4, outdated.Result["sequence"].AsInt());
            Assert.Null(world.FieldStateRow());

            // Without a number the draft that is there is meant.
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();

            // And then there is none left.
            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.DraftNotFound);
        }

        [Fact]
        public void a_dead_draft_and_a_planted_one_are_no_draft()
        {
            var world = new TextWorld();
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: world.Now.AddDays(-2), expiresOn: world.Now);
            world.Send(TextWorld.Caller, world.Commit()).AssertRejected(TextErrors.DraftNotFound);

            var planted = new TextWorld();
            planted.Draft(TextWorld.Caller, "<script>", TextWorld.Plain, owner: TextWorld.Caller);
            planted.Send(TextWorld.Caller, planted.Commit()).AssertRejected(TextErrors.DraftNotFound);
            Assert.Null(planted.FieldStateRow());
        }

        // ---- draft.bind --------------------------------------------------------------------

        [Fact]
        public void bind_the_creator_of_a_new_record_adopts_without_write_access()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, true);
            DateTime created = world.Now.AddSeconds(-4);
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = created;
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, created);
            world.Record.ModifiedBy = TextWorld.Other;
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created.AddSeconds(-20));

            TextAnswer answer = world.Send(TextWorld.Caller, world.Bind());
            answer.AssertDone();
            Assert.True(answer.Result["bound"].AsBool());
            Assert.True(answer.Result["committed"].AsBool());
            Assert.Equal(1, answer.Result["version"].AsInt());
            Assert.Equal(0, answer.Result["images"].AsInt());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
            Assert.Null(world.DraftRow(TextWorld.Caller));
        }

        [Fact]
        public void bind_a_draft_that_does_not_fit_the_saved_text_is_bound_and_kept_as_a_draft()
        {
            var world = new TextWorld();
            DateTime saved = world.Now.AddMinutes(-3);
            DateTime expires = saved.AddHours(TextLimits.DraftTtlHours);
            world.UnboundDraft(TextWorld.Caller, "**Entwurf**", "Entwurf", sequence: 7, savedOn: saved, expiresOn: expires);
            world.Draft(TextWorld.Caller, "alter Entwurf am Datensatz", "alt", sequence: 2);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Bind());
            answer.AssertDone();
            Assert.True(answer.Result["bound"].AsBool());
            Assert.False(answer.Result["committed"].AsBool());
            Assert.Equal(0, answer.Result["version"].AsInt());
            Assert.Null(world.FieldStateRow());
            Assert.Null(world.UnboundDraftRow(TextWorld.Caller));

            // The draft now belongs to the record, with everything it had.
            FakeRow bound = world.DraftRow(TextWorld.Caller);
            Assert.Equal("**Entwurf**", bound.Values.Text(TextColumns.Markdown));
            Assert.Equal(PlainText.Hash("Entwurf"), bound.Values.Text(TextColumns.PlainHash));
            Assert.Equal(7, bound.Values.Number(TextColumns.Sequence));
            Assert.Equal(TextWorld.RecordId, bound.Values.Text(TextColumns.RecordId));
            Assert.False(bound.Values.Has(TextColumns.DraftId));
            Assert.Equal(TextWorld.Id(TextWorld.Caller), bound.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(saved, bound.Values.Time(TextColumns.SavedOn));
            Assert.Equal(expires, bound.Values.Time(TextColumns.ExpiresOn));
            Assert.Equal(FakePlatform.SystemUserId, bound.OwnerId);
        }

        [Fact]
        public void bind_a_draft_based_on_no_version_is_not_adopted_over_a_version_of_the_same_text()
        {
            // Somebody already made a version of exactly this text. The draft of the new
            // record is based on none, so condition three fails: bound, and not adopted.
            var world = new TextWorld();
            world.FieldState("Fassung 2", TextWorld.Plain, 2);
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);

            TextAnswer answer = world.Send(TextWorld.Caller, world.Bind());
            answer.AssertDone();
            Assert.True(answer.Result["bound"].AsBool());
            Assert.False(answer.Result["committed"].AsBool());
            Assert.Equal(0, answer.Result["version"].AsInt());
            FakeRow state = world.FieldStateRow();
            Assert.Equal("Fassung 2", state.Values.Text(TextColumns.Markdown));
            Assert.Equal(2, state.Values.Number(TextColumns.Version));
            Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
            Assert.Equal(TextWorld.Markdown, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
        }

        [Fact]
        public void bind_adopting_removes_a_draft_the_caller_already_had_at_the_record()
        {
            var world = new TextWorld();
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Draft(TextWorld.Caller, "alter Entwurf am Datensatz", "alt");

            TextAnswer answer = world.Send(TextWorld.Caller, world.Bind());
            answer.AssertDone();
            Assert.True(answer.Result["committed"].AsBool());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            Assert.Null(world.DraftRow(TextWorld.Caller));
            Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
        }

        [Fact]
        public void bind_knows_only_the_draft_of_the_caller_under_the_id_the_request_names()
        {
            var world = new TextWorld();
            world.UnboundDraft(TextWorld.Other, TextWorld.Markdown, TextWorld.Plain);
            world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, "d0000000-0000-4000-8000-000000000001");
            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.Bind()).AssertRejected(TextErrors.DraftNotFound);
            Assert.Equal(before, world.ServiceRows());
        }

        // ---- the attack: an old record, its creator may only read --------------------------

        [Fact]
        public void the_creator_of_an_old_record_who_may_only_read_cannot_make_a_version()
        {
            var world = new TextWorld();
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = world.Now.AddDays(-400);
            world.SaveHost(TextWorld.Plain, TextWorld.Other, world.Now.AddDays(-30));
            world.GrantHost(TextWorld.Caller, true, false, true);

            // He saves a draft for an unsaved record with the hash of today's plain text.
            // That needs nothing but the right to create records of the table.
            world.Send(TextWorld.Caller, world.SaveUnboundDraft("[Klick](https://example.com/falle)", TextWorld.Plain)).AssertDone();
            Assert.NotNull(world.UnboundDraftRow(TextWorld.Caller));
            string before = world.ServiceRows();

            // draft.bind: (a) fails at S, (b) at M, (c) at the grace.
            world.Send(TextWorld.Caller, world.Bind()).AssertRejected(TextErrors.BindDenied);
            Assert.Equal(before, world.ServiceRows());

            // field.read: nothing is caught up, for him and for anybody else.
            world.GrantHost(TextWorld.Other, true, true, false);
            foreach (Guid reader in new[] { TextWorld.Caller, TextWorld.Other })
            {
                TextAnswer read = world.Send(reader, world.RecordRequest(RequestKinds.FieldRead));
                read.AssertDone();
                Assert.Equal("none", read.Result["state"].AsString());
                Assert.Null(read.Row[TextColumns.Markdown]);
            }

            Assert.Equal(before, world.ServiceRows());
            Assert.Null(world.FieldStateRow());

            // Not with a draft at the record either: saving that needs write access.
            world.Send(TextWorld.Caller, world.SaveDraft("x", TextWorld.Plain)).AssertRejected(TextErrors.HostNotWritable);

            // The same record, the same draft, but created just now: that is alternative (c).
            world.Record.CreatedOn = world.Now.AddSeconds(-TextLimits.AdoptionGraceSeconds);
            world.Send(TextWorld.Caller, world.Bind()).AssertDone();
            Assert.NotNull(world.FieldStateRow());
        }

        // ---- the attack: a new record, its creator may only create and read ----------------

        /// <summary>
        /// The caller, who may create and read but not write, has just created the record,
        /// so he is also the one who saved it last. Somebody with write access has then
        /// formatted the text: version 1, and the host record is untouched by it.
        /// </summary>
        private static TextWorld FormattedBySomebodyElse()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, true);
            world.GrantHost(TextWorld.Other, true, true, false);
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = world.Now;
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now);
            world.Platform.Advance(TimeSpan.FromSeconds(30));
            world.Send(TextWorld.Other, world.SaveDraft("[Hallo](https://example.com/echt) Welt", TextWorld.Plain)).AssertDone();
            world.Send(TextWorld.Other, world.Commit()).AssertDone();
            Assert.Equal(1, world.FieldStateRow().Values.Number(TextColumns.Version));
            world.Platform.Advance(TimeSpan.FromSeconds(30));
            return world;
        }

        [Fact]
        public void bind_the_creator_without_write_access_does_not_replace_the_version_of_somebody_else()
        {
            TextWorld world = FormattedBySomebodyElse();
            TextAnswer read = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal(1, read.Result["version"].AsInt());

            // He names the version he has read as the one he starts from, under a new draft
            // id: saving that asks for nothing but the right to create records.
            world.Send(
                TextWorld.Caller,
                world.SaveUnboundDraft("[Hallo](https://example.com/falle) Welt", TextWorld.Plain, baseVersion: 1)).AssertDone();
            Assert.Equal(1, world.UnboundDraftRow(TextWorld.Caller).Values.Number(TextColumns.Version));

            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.Bind()).AssertRejected(TextErrors.BindDenied);
            Assert.Equal(before, world.ServiceRows());

            // Not hours later either, as long as nobody else saves the record, and a read by
            // anybody does not do it for him.
            world.Platform.Advance(TimeSpan.FromHours(5));
            world.Send(TextWorld.Caller, world.Bind()).AssertRejected(TextErrors.BindDenied);
            foreach (Guid reader in new[] { TextWorld.Caller, TextWorld.Other })
            {
                TextAnswer again = world.Send(reader, world.RecordRequest(RequestKinds.FieldRead));
                Assert.Equal("current", again.Result["state"].AsString());
                Assert.Equal("[Hallo](https://example.com/echt) Welt", again.Row.Text(TextColumns.Markdown));
            }

            Assert.Equal(before, world.ServiceRows());

            // With write access the same draft is adopted: that is alternative (a).
            world.GrantHost(TextWorld.Caller, true, true, true);
            TextAnswer allowed = world.Send(TextWorld.Caller, world.Bind());
            allowed.AssertDone();
            Assert.True(allowed.Result["committed"].AsBool());
            Assert.Equal(2, allowed.Result["version"].AsInt());
        }

        [Fact]
        public void a_change_of_formatting_alone_needs_write_access_at_the_moment_of_the_adoption()
        {
            // The caller has write access, saves the record and formats it: version 1 and a
            // draft based on it. Then he loses the access. He is still who saved last.
            var world = new TextWorld();
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now);
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain)).AssertDone();
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("*Hallo* Welt", TextWorld.Plain, 1, 1)).AssertDone();
            world.GrantHost(TextWorld.Caller, true, false, false);

            string before = world.ServiceRows();
            world.Send(TextWorld.Caller, world.Commit(1)).AssertRejected(TextErrors.CommitDenied);
            Assert.Equal(before, world.ServiceRows());
            Assert.Equal(TextWorld.Markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));

            world.GrantHost(TextWorld.Caller, true, true, false);
            world.Send(TextWorld.Caller, world.Commit(1)).AssertDone();
            Assert.Equal("*Hallo* Welt", world.FieldStateRow().Values.Text(TextColumns.Markdown));
        }

        [Theory]
        [InlineData("commit")]
        [InlineData("bind")]
        [InlineData("read")]
        public void save_and_close_with_a_changed_text_is_adopted_without_write_access(string way)
        {
            // There is a version, but of the text before. The caller has changed the text
            // and saved the record, and that very save took his write access away, as a
            // change of the status or of the owner does. His draft stands for his own text.
            var world = new TextWorld();
            world.FieldState("**alter** Text", "alter Text", 3);
            world.SaveHost("neuer Text", TextWorld.Caller, world.Now);
            world.GrantHost(TextWorld.Caller, true, false, false);
            DateTime saved = world.Now.AddSeconds(-20);
            if (way == "bind")
            {
                world.UnboundDraft(TextWorld.Caller, "**neuer** Text", "neuer Text", savedOn: saved, baseVersion: 3);
                TextAnswer bound = world.Send(TextWorld.Caller, world.Bind());
                bound.AssertDone();
                Assert.True(bound.Result["committed"].AsBool());
            }
            else
            {
                world.Draft(TextWorld.Caller, "**neuer** Text", "neuer Text", baseVersion: 3, savedOn: saved);
                RowValues request = way == "commit" ? world.Commit(3) : world.RecordRequest(RequestKinds.FieldRead);
                world.Send(TextWorld.Caller, request).AssertDone();
            }

            AssertAdopted(world, TextWorld.Caller, "**neuer** Text", "neuer Text", 4);
        }

        // ---- late adoption (field.read) ----------------------------------------------------

        [Fact]
        public void late_a_field_state_that_fits_leaves_nothing_to_do()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 3);
            string before = world.ServiceRows();

            TextAnswer answer = world.Send(TextWorld.Other, ReadAs(world, TextWorld.Other));
            answer.AssertDone();
            Assert.Equal("current", answer.Result["state"].AsString());
            Assert.Equal("Fassung", answer.Row[TextColumns.Markdown]);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void late_an_emptied_field_does_not_keep_its_copy()
        {
            var world = new TextWorld();
            world.FieldState("**geheim**", "geheim", 3, staleSince: world.Now.AddDays(-2));
            world.Record.Text[TextWorld.Field] = string.Empty;

            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            FakeRow state = world.FieldStateRow();
            Assert.False(state.Values.Has(TextColumns.Markdown));
            Assert.Equal("{\"directory\":[]}", state.Values.Text(TextColumns.Data));
            Assert.Equal(PlainText.Hash(string.Empty), state.Values.Text(TextColumns.PlainHash));
            Assert.Equal(4, state.Values.Number(TextColumns.Version));
            Assert.Equal(TextWorld.Id(FakePlatform.SystemUserId), state.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(TextRules.RulesVersion, state.Values.Number(TextColumns.RulesVersion));
            Assert.Equal(world.Now, state.Values.Time(TextColumns.SavedOn));
            Assert.False(state.Values.Has(TextColumns.StaleSince));
            Assert.Null(answer.Row[TextColumns.Markdown]);

            // A column the platform returns without a value is an empty text as well.
            var missing = new TextWorld();
            missing.FieldState("**geheim**", "geheim", 3);
            missing.Record.Text[TextWorld.Field] = null;
            missing.Send(TextWorld.Caller, missing.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            Assert.False(missing.FieldStateRow().Values.Has(TextColumns.Markdown));
        }

        [Fact]
        public void late_the_reader_triggers_the_adoption_and_the_editor_decides_it()
        {
            // "Save and close": the form saved, the control never got to draft.commit.
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, false, false);
            world.FieldState("alt", "alter Text", 2);
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now.AddMinutes(-20));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 2, savedOn: world.Now.AddMinutes(-21), expiresOn: world.Now.AddHours(2));

            // Somebody who may only read opens the record.
            TextAnswer answer = world.Send(TextWorld.Other, ReadAs(world, TextWorld.Other));
            answer.AssertDone();
            Assert.Equal("current", answer.Result["state"].AsString());
            Assert.Equal(TextWorld.Markdown, answer.Row[TextColumns.Markdown]);
            Assert.Equal(TextWorld.Id(TextWorld.Caller), answer.Result["actorUserId"].AsString());
            AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 3);
            Assert.Null(world.DraftRow(TextWorld.Caller));
        }

        [Fact]
        public void late_an_editor_who_may_no_longer_write_and_did_not_save_last_leaves_no_version()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Caller, true, false, false);
            world.GrantHost(TextWorld.Other, true, true, false);
            world.SaveHost(TextWorld.Plain, TextWorld.Other, world.Now.AddMinutes(-1));
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: world.Now.AddMinutes(-21), expiresOn: world.Now.AddHours(2));
            string before = world.ServiceRows();

            TextAnswer answer = world.Send(TextWorld.Other, ReadAs(world, TextWorld.Other));
            answer.AssertDone();
            Assert.Equal("none", answer.Result["state"].AsString());
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void late_write_access_of_an_editor_needs_an_active_user_with_read_and_write()
        {
            Func<TextWorld> start = () =>
            {
                var world = new TextWorld();
                world.GrantHost(TextWorld.Other, true, false, false);
                world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                return world;
            };
            Func<TextWorld, string> state = world =>
            {
                TextAnswer answer = world.Send(TextWorld.Other, ReadAs(world, TextWorld.Other));
                answer.AssertDone();
                return answer.Result["state"].AsString();
            };

            // Read and write: adopted.
            Assert.Equal("current", state(start()));

            // Deactivated: not adopted, and the access is not even asked for.
            TextWorld inactive = start();
            inactive.Platform.User(TextWorld.Caller).Active = false;
            Assert.Equal("none", state(inactive));
            Assert.DoesNotContain("rights.access " + TextWorld.Table, inactive.Platform.AllCalls);

            // Write without read.
            TextWorld blind = start();
            blind.Record.Readers.Remove(TextWorld.Caller);
            Assert.Equal("none", state(blind));

            // A table of the organization: both privileges of the editor decide.
            TextWorld shared = start();
            shared.Account.OrganizationOwned = true;
            Assert.Equal("current", state(shared));
            Assert.DoesNotContain("rights.access " + TextWorld.Table, shared.Platform.AllCalls);

            TextWorld sharedWithoutWrite = start();
            sharedWithoutWrite.Account.OrganizationOwned = true;
            sharedWithoutWrite.Platform.User(TextWorld.Caller).Privileges.Remove(sharedWithoutWrite.Account.WritePrivilege);
            Assert.Equal("none", state(sharedWithoutWrite));

            TextWorld sharedWithoutRead = start();
            sharedWithoutRead.Account.OrganizationOwned = true;
            sharedWithoutRead.Platform.User(TextWorld.Caller).Privileges.Remove(sharedWithoutRead.Account.ReadPrivilege);
            Assert.Equal("none", state(sharedWithoutRead));
        }

        [Fact]
        public void late_of_the_drafts_that_fulfil_the_rule_the_last_saved_one_is_adopted()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.GrantHost(TextWorld.Stranger, true, false, false);
            world.Draft(TextWorld.Caller, "von A", TextWorld.Plain, savedOn: world.Now.AddMinutes(-30), expiresOn: world.Now.AddHours(1));
            world.Draft(TextWorld.Other, "von B", TextWorld.Plain, savedOn: world.Now.AddMinutes(-20), expiresOn: world.Now.AddHours(1));

            // The last saved one is of somebody who may not: it is passed over.
            world.Draft(TextWorld.Stranger, "von C", TextWorld.Plain, savedOn: world.Now.AddMinutes(-10), expiresOn: world.Now.AddHours(1));

            // Drafts that do not count at all: another text, dead, planted.
            world.Draft(TextWorld.Admin, "anderer Text", "etwas anderes", savedOn: world.Now.AddMinutes(-1), expiresOn: world.Now.AddHours(1));

            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            AssertAdopted(world, TextWorld.Other, "von B", TextWorld.Plain, 1);
            Assert.Null(world.DraftRow(TextWorld.Other));
            Assert.NotNull(world.DraftRow(TextWorld.Caller));
            Assert.NotNull(world.DraftRow(TextWorld.Stranger));
        }

        [Fact]
        public void late_dead_and_planted_drafts_are_not_adopted()
        {
            var dead = new TextWorld();
            dead.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: dead.Now.AddDays(-1), expiresOn: dead.Now);
            dead.Send(TextWorld.Caller, dead.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            Assert.Null(dead.FieldStateRow());

            var planted = new TextWorld();
            planted.Draft(TextWorld.Caller, "<img src=x>", TextWorld.Plain, owner: TextWorld.Caller);
            TextAnswer answer = planted.Send(TextWorld.Caller, planted.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.Equal("none", answer.Result["state"].AsString());
            Assert.Null(planted.FieldStateRow());
        }

        [Fact]
        public void late_only_the_ten_drafts_saved_last_are_looked_at()
        {
            var world = new TextWorld();
            Assert.Equal(10, TextLimits.AdoptionCandidates);

            // The oldest draft is of somebody who may; the ten after it are of people who may not.
            world.Draft(TextWorld.Caller, "darf", TextWorld.Plain, savedOn: world.Now.AddMinutes(-60), expiresOn: world.Now.AddHours(1));
            for (int index = 0; index < TextLimits.AdoptionCandidates; index++)
            {
                var user = new Guid("77777777-7777-4777-8777-" + index.ToString("x12", CultureInfo.InvariantCulture));
                world.Platform.AddUser(user);
                world.Draft(user, "darf nicht", TextWorld.Plain, savedOn: world.Now.AddMinutes(-30 + index), expiresOn: world.Now.AddHours(1));
            }

            string before = world.ServiceRows();
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            Assert.Equal("none", answer.Result["state"].AsString());
            Assert.Equal(before, world.ServiceRows());
            Assert.Contains(
                "rows.query by key range d|account|" + TextWorld.RecordId + "|description|% genuine hash notExpired order=SavedOnDescending top=10",
                world.Platform.AllCalls);
        }

        [Fact]
        public void late_the_one_draft_of_the_creator_for_an_unsaved_record_is_bound_and_adopted()
        {
            Func<TextWorld> start = () =>
            {
                var world = new TextWorld();
                world.GrantHost(TextWorld.Caller, true, false, true);
                world.GrantHost(TextWorld.Other, true, false, false);
                world.Record.CreatedBy = TextWorld.Caller;
                world.Record.CreatedOn = world.Now.AddMinutes(-30);
                world.SaveHost(TextWorld.Plain, TextWorld.Admin, world.Now.AddMinutes(-29));
                return world;
            };
            Func<TextWorld, DateTime> created = world => world.Record.CreatedOn;
            Func<TextWorld, string> read = world =>
            {
                TextAnswer answer = world.Send(TextWorld.Other, ReadAs(world, TextWorld.Other));
                answer.AssertDone();
                return answer.Result["state"].AsString();
            };

            // Exactly one, saved within the grace of the creation: alternative (c).
            TextWorld one = start();
            one.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created(one).AddSeconds(TextLimits.AdoptionGraceSeconds), expiresOn: one.Now.AddHours(1));
            Assert.Equal("current", read(one));
            AssertAdopted(one, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
            Assert.Null(one.UnboundDraftRow(TextWorld.Caller));

            // Saved a second too late.
            TextWorld late = start();
            late.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created(late).AddSeconds(TextLimits.AdoptionGraceSeconds + 1), expiresOn: late.Now.AddHours(1));
            Assert.Equal("none", read(late));
            Assert.NotNull(late.UnboundDraftRow(TextWorld.Caller));

            // Two that fit: nobody can tell which belongs to this record.
            TextWorld two = start();
            two.UnboundDraft(TextWorld.Caller, "eins", TextWorld.Plain, savedOn: created(two), expiresOn: two.Now.AddHours(1));
            two.UnboundDraft(TextWorld.Caller, "zwei", TextWorld.Plain, "d0000000-0000-4000-8000-000000000002", savedOn: created(two), expiresOn: two.Now.AddHours(1));
            Assert.Equal("none", read(two));
            Assert.Null(two.FieldStateRow());

            // Of somebody who is not the creator.
            TextWorld notCreator = start();
            notCreator.UnboundDraft(TextWorld.Stranger, TextWorld.Markdown, TextWorld.Plain, savedOn: created(notCreator), expiresOn: notCreator.Now.AddHours(1));
            Assert.Equal("none", read(notCreator));

            // For another column of the table, with the same text.
            TextWorld otherField = start();
            otherField.Account.AddColumn("notes");
            otherField.Platform.AddRow(
                RowKinds.Draft,
                TextKeys.UnboundDraft(TextWorld.Id(TextWorld.Caller), TextWorld.Table, TextWorld.DraftId, "notes"),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, TextWorld.Table)
                    .Set(TextColumns.SourceField, "notes")
                    .Set(TextColumns.DraftId, TextWorld.DraftId)
                    .Set(TextColumns.ActorUserId, TextWorld.Id(TextWorld.Caller))
                    .Set(TextColumns.PlainHash, PlainText.Hash(TextWorld.Plain))
                    .Set(TextColumns.Markdown, TextWorld.Markdown)
                    .Set(TextColumns.Sequence, 1)
                    .Set(TextColumns.SavedOn, created(otherField))
                    .Set(TextColumns.ExpiresOn, otherField.Now.AddHours(1)));
            Assert.Equal("none", read(otherField));

            // A field state is there already, of another text: the search is not even made.
            TextWorld withState = start();
            withState.FieldState(null, string.Empty, 1);
            withState.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: created(withState), expiresOn: withState.Now.AddHours(1));
            Assert.Equal("none", read(withState));
            foreach (string call in withState.Platform.AllCalls)
            {
                Assert.False(call.StartsWith("rows.query by key range dn|", StringComparison.Ordinal), call);
            }

            // An empty plain text: nothing happens.
            TextWorld empty = start();
            empty.Record.Text[TextWorld.Field] = string.Empty;
            empty.UnboundDraft(TextWorld.Caller, "x", string.Empty, savedOn: created(empty), expiresOn: empty.Now.AddHours(1));
            Assert.Equal("none", read(empty));
            Assert.Null(empty.FieldStateRow());
        }

        [Fact]
        public void late_a_draft_at_the_record_that_fails_the_rule_does_not_hold_back_the_creators()
        {
            // §6.9 no. 4: the drafts for an unsaved record are looked at only if there is
            // "neither a field state nor a hit". A hit is a draft that was adopted. One
            // that fits the text and that the rule did not let through is none.
            Func<bool, TextWorld> start = withDraftAtTheRecord =>
            {
                var world = new TextWorld();
                world.GrantHost(TextWorld.Caller, true, false, true);
                world.GrantHost(TextWorld.Other, true, false, false);
                world.Record.CreatedBy = TextWorld.Caller;
                world.Record.CreatedOn = world.Now.AddMinutes(-30);
                world.SaveHost(TextWorld.Plain, TextWorld.Admin, world.Now.AddMinutes(-29));

                // The creator's draft for the unsaved record: alternative (c) would hold.
                world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, savedOn: world.Record.CreatedOn, expiresOn: world.Now.AddHours(1));
                if (withDraftAtTheRecord)
                {
                    // Somebody else's draft at the record. It fits the text; its editor may
                    // not write, did not save last and did not create the record.
                    world.Draft(TextWorld.Other, "von jemand anderem", TextWorld.Plain, savedOn: world.Now.AddMinutes(-40), expiresOn: world.Now.AddHours(1));
                }

                return world;
            };

            foreach (bool withDraftAtTheRecord in new[] { true, false })
            {
                TextWorld world = start(withDraftAtTheRecord);
                TextAnswer adopted = world.Send(TextWorld.Admin, ReadAs(world, TextWorld.Admin));
                adopted.AssertDone();
                Assert.Equal("current", adopted.Result["state"].AsString());
                AssertAdopted(world, TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, 1);
                Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
                Assert.Contains(world.Platform.AllCalls, call => call.StartsWith("rows.query by key range dn|", StringComparison.Ordinal));

                // The other draft stays where it is, for its editor.
                Assert.Equal(withDraftAtTheRecord, world.DraftRow(TextWorld.Other) != null);
            }

            // Possibility (c) stays the only door: a draft of the creator from long after
            // the creation is not adopted, although the creator saved the record last.
            TextWorld late = start(true);
            late.SaveHost(TextWorld.Plain, TextWorld.Caller, late.Now.AddMinutes(-1));
            late.UnboundDraftRow(TextWorld.Caller).Values[TextColumns.SavedOn] = late.Now.AddMinutes(-1);
            string before = late.ServiceRows();
            TextAnswer nothing = late.Send(TextWorld.Admin, ReadAs(late, TextWorld.Admin));
            nothing.AssertDone();
            Assert.Equal("none", nothing.Result["state"].AsString());
            Assert.Equal(before, late.ServiceRows());
        }

        [Fact]
        public void late_a_draft_at_the_record_goes_before_the_one_for_an_unsaved_record()
        {
            var world = new TextWorld();
            world.Record.CreatedBy = TextWorld.Caller;
            world.Record.CreatedOn = world.Now.AddMinutes(-1);
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now.AddMinutes(-1));
            world.UnboundDraft(TextWorld.Caller, "ungebunden", TextWorld.Plain, savedOn: world.Now.AddMinutes(-2), expiresOn: world.Now.AddHours(1));
            world.Draft(TextWorld.Caller, "am Datensatz", TextWorld.Plain, savedOn: world.Now.AddMinutes(-2), expiresOn: world.Now.AddHours(1));

            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
            AssertAdopted(world, TextWorld.Caller, "am Datensatz", TextWorld.Plain, 1);
            Assert.NotNull(world.UnboundDraftRow(TextWorld.Caller));
        }

        [Fact]
        public void late_nothing_is_adopted_for_a_reader_who_cannot_read_or_a_column_that_lost_its_support()
        {
            var noRead = new TextWorld();
            noRead.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            string before = noRead.ServiceRows();
            noRead.Send(TextWorld.Stranger, ReadAs(noRead, TextWorld.Stranger)).AssertRejected(TextErrors.HostNotReadable);
            Assert.Equal(before, noRead.ServiceRows());

            // U is asked without the cache before a field state is changed: the column was
            // supported a moment ago, and the cache still says so.
            var secured = new TextWorld();
            secured.Send(TextWorld.Caller, secured.SaveDraft(TextWorld.Markdown, TextWorld.Plain)).AssertDone();
            secured.Account.Columns[TextWorld.Field].Secured = true;
            before = secured.ServiceRows();
            secured.Send(TextWorld.Caller, secured.RecordRequest(RequestKinds.FieldRead)).AssertRejected(TextErrors.ColumnNotSupported);
            secured.Send(TextWorld.Caller, secured.Commit()).AssertRejected(TextErrors.ColumnNotSupported);
            Assert.Equal(before, secured.ServiceRows());
        }

        private static RowValues ReadAs(TextWorld world, Guid reader)
        {
            // The reader needs the Read privilege and read access; write access he has only
            // where a test gave it to him.
            FakeUser user = world.Platform.User(reader);
            if (reader != TextWorld.Stranger)
            {
                user.Privileges.Add(world.Account.ReadPrivilege);
                world.Record.Readers.Add(reader);
            }

            return world.RecordRequest(RequestKinds.FieldRead);
        }
    }
}
