using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The result step (Retrieve, stage 40; contract §6.1 step 5): the answer of a reading
    /// request is worked out at every retrieve, with the state of that moment, and only
    /// under the six conditions of `resultStep.answersIf`. Each of them is broken here.
    /// </summary>
    public sealed class TextResultStepTests
    {
        private static bool Writes(string call)
        {
            return call.StartsWith("rows.create", StringComparison.Ordinal)
                || call.StartsWith("rows.update", StringComparison.Ordinal)
                || call.StartsWith("rows.delete", StringComparison.Ordinal);
        }

        private static TextAnswer Again(TextWorld world, Guid user, Guid id, params string[] columns)
        {
            return new TextAnswer(id, world.Platform.Retrieve(user, id, columns));
        }

        [Fact]
        public void the_six_conditions_are_those_of_the_contract()
        {
            Assert.Equal(
                new[] { "request", "done", "computed", "createdByCaller", "sameUser", "notExpired" },
                TestData.Contract["resultStep"]["answersIf"].Strings());
            Assert.Equal(TestData.Contract["resultStep"]["answersIf"].Strings(), TextRules.ResultStepAnswersIf);
        }

        [Fact]
        public void the_answer_is_worked_out_at_every_retrieve_with_the_state_of_that_moment()
        {
            var world = new TextWorld();
            TextAnswer first = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            first.AssertDone();
            Assert.Equal("none", first.Result["state"].AsString());
            Assert.Equal(0, first.Result["draftSequence"].AsInt());

            // Nothing of the answer is stored.
            FakeRow stored = world.Platform.Row(first.Id);
            Assert.False(stored.Values.Has(TextColumns.Result));
            Assert.False(stored.Values.Has(TextColumns.Markdown));

            // A draft is saved: the same request row now answers with its sequence number.
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 4)).AssertDone();
            Assert.Equal(4, Again(world, TextWorld.Caller, first.Id).Result["draftSequence"].AsInt());

            // It is adopted: the same row answers with the version.
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            TextAnswer current = Again(world, TextWorld.Caller, first.Id);
            Assert.Equal("current", current.Result["state"].AsString());
            Assert.Equal(1, current.Result["version"].AsInt());
            Assert.Equal(TextWorld.Markdown, current.Row[TextColumns.Markdown]);
            Assert.Equal(PlainText.Hash(TextWorld.Plain), current.Result["storedHash"].AsString());
            Assert.Equal(world.Now, TextProtocolScenarioTests.Time(current.Result["modifiedOn"].AsString()));

            // The field is saved with another text: stale, and for somebody who may write, with the text.
            world.SaveHost("Neuer Text", TextWorld.Other, world.Now);
            TextAnswer stale = Again(world, TextWorld.Caller, first.Id);
            Assert.Equal("stale", stale.Result["state"].AsString());
            Assert.False(stale.Result["withheld"].AsBool());
            Assert.Equal(TextWorld.Markdown, stale.Row[TextColumns.Markdown]);
            Assert.Equal(PlainText.Hash("Neuer Text"), stale.Result["storedHash"].AsString());

            // Still nothing of it is stored, and the retrieves wrote nothing.
            Assert.False(world.Platform.Row(first.Id).Values.Has(TextColumns.Result));
            Assert.Equal(stored.Version, world.Platform.Row(first.Id).Version);
        }

        [Fact]
        public void a_retrieve_writes_nothing()
        {
            var world = new TextWorld();

            // A state the create would change: a stale version without its mark, and a draft to catch up on.
            world.FieldState("alt", "alter Text", 2);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            world.Platform.RemoveRow(world.FieldStateRow().Id);
            world.FieldState("alt", "alter Text", 2);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 2);
            string before = world.Platform.Fingerprint();

            TextAnswer again = Again(world, TextWorld.Caller, answer.Id);
            Assert.Equal("stale", again.Result["state"].AsString());
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.StaleSince));
            foreach (string call in world.Platform.LastCalls)
            {
                Assert.False(Writes(call), "the result step wrote: " + call);
            }
        }

        [Fact]
        public void only_the_user_who_created_the_request_gets_an_answer()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, true, false);
            world.FieldState("Fassung", TextWorld.Plain, 3);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("Fassung", answer.Row[TextColumns.Markdown]);

            // The row is shared with somebody who could read the field himself.
            world.Platform.Share(answer.Id, TextWorld.Other);
            TextAnswer foreign = Again(world, TextWorld.Other, answer.Id);
            Assert.Equal(RequestStatuses.Done, foreign.Row.Number(TextColumns.RequestStatus));
            Assert.Null(foreign.ResultText);
            Assert.Null(foreign.Row[TextColumns.Markdown]);
            foreach (string call in world.Platform.LastCalls)
            {
                Assert.False(call.StartsWith("hosts.", StringComparison.Ordinal), call);
            }

            // SYSTEM reading the row gets the stored row as well.
            StepCall asSystem = FakePlatform.Call("Retrieve", 40, FakePlatform.SystemUserId);
            asSystem.Delivered = new RowValues();
            asSystem.DeliveredId = answer.Id;
            world.Platform.Step(asSystem);
            Assert.Equal(0, asSystem.Delivered.Count);

            // The creator, in a call somebody else started.
            StepCall inTheNameOf = FakePlatform.Call("Retrieve", 40, TextWorld.Caller);
            inTheNameOf.InitiatingUserId = TextWorld.Other;
            inTheNameOf.Delivered = new RowValues();
            inTheNameOf.DeliveredId = answer.Id;
            world.Platform.Step(inTheNameOf);
            Assert.Equal(0, inTheNameOf.Delivered.Count);

            // And the creator himself.
            StepCall own = FakePlatform.Call("Retrieve", 40, TextWorld.Caller);
            own.Delivered = new RowValues();
            own.DeliveredId = answer.Id;
            Assert.Equal("field.read", world.Platform.Step(own).RequestKind);
            Assert.Equal("Fassung", own.Delivered[TextColumns.Markdown]);
        }

        [Fact]
        public void a_dead_request_row_is_not_answered_any_more()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal(world.Now.AddMinutes(10), answer.Row.Time(TextColumns.ExpiresOn));

            world.Platform.Advance(TimeSpan.FromMinutes(TextLimits.RequestTtlMinutes) - TimeSpan.FromSeconds(1));
            Assert.Equal("current", Again(world, TextWorld.Caller, answer.Id).Result["state"].AsString());

            // The moment the expiry is reached the row is dead.
            world.Platform.Advance(TimeSpan.FromSeconds(1));
            TextAnswer dead = Again(world, TextWorld.Caller, answer.Id);
            Assert.Equal(RequestStatuses.Done, dead.Row.Number(TextColumns.RequestStatus));
            Assert.Null(dead.ResultText);
            Assert.Null(dead.Row[TextColumns.Markdown]);
        }

        [Fact]
        public void a_row_without_an_expiry_or_without_a_status_is_not_answered()
        {
            // The plug-in was not active when the row was created: it is stored as it was sent.
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            world.Platform.PluginActive = false;
            RowValues request = world.RecordRequest(RequestKinds.FieldRead);
            Guid id = world.Platform.Create(TextWorld.Caller, request);
            RowValues asStored = world.Platform.Retrieve(TextWorld.Caller, id);
            Assert.False(asStored.Has(TextColumns.RequestStatus));
            Assert.False(asStored.Has(TextColumns.ExpiresOn));
            Assert.Equal(TextWorld.RecordId, asStored.Text(TextColumns.RecordId));

            // Later it is active again: the row still has no answer.
            world.Platform.PluginActive = true;
            TextAnswer later = Again(world, TextWorld.Caller, id);
            Assert.False(later.Row.Has(TextColumns.RequestStatus));
            Assert.Null(later.ResultText);
            Assert.Null(later.Row[TextColumns.Markdown]);
        }

        [Theory]
        [InlineData("no expiry")]
        [InlineData("another row kind")]
        [InlineData("a record id that is none")]
        [InlineData("a table name that is none")]
        public void a_row_that_only_looks_like_an_answered_request_is_not_answered(string flaw)
        {
            // Without the plug-in a role holder stores a row as he sends it, status included.
            // Each of these rows has everything an answered request has but one thing.
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            world.Platform.PluginActive = false;
            RowValues row = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.RequestStatus, RequestStatuses.Done)
                .Set(TextColumns.ExpiresOn, world.Now.AddMinutes(5));
            switch (flaw)
            {
                case "no expiry":
                    row.Set(TextColumns.ExpiresOn, null);
                    break;
                case "another row kind":
                    row.Set(TextColumns.Kind, RowKinds.Draft);
                    break;
                case "a record id that is none":
                    row.Set(TextColumns.RecordId, "KEINE-ID");
                    break;
                default:
                    row.Set(TextColumns.RecordTable, "Account");
                    break;
            }

            Guid id = world.Platform.Create(TextWorld.Caller, row);
            world.Platform.PluginActive = true;

            // The complete one of the same kind is answered, so the flaw is what decides.
            RowValues complete = world.RecordRequest(RequestKinds.FieldRead)
                .Set(TextColumns.RequestStatus, RequestStatuses.Done)
                .Set(TextColumns.ExpiresOn, world.Now.AddMinutes(5));
            world.Platform.PluginActive = false;
            Guid completeId = world.Platform.Create(TextWorld.Caller, complete);
            world.Platform.PluginActive = true;
            Assert.Equal("current", Again(world, TextWorld.Caller, completeId).Result["state"].AsString());

            TextAnswer answer = Again(world, TextWorld.Caller, id);
            Assert.Equal(new[] { "rows.query by id top=1" }, world.Platform.LastCalls);
            Assert.Equal(RequestStatuses.Done, answer.Row.Number(TextColumns.RequestStatus));
            Assert.Null(answer.ResultText);
            Assert.Null(answer.Row[TextColumns.Markdown]);
            Assert.Null(answer.Row[TextColumns.ErrorCode]);
        }

        [Fact]
        public void what_was_rejected_or_stored_at_create_is_not_worked_out_again()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);

            // Rejected at create; then the reason goes away.
            world.GrantHost(TextWorld.Caller, false, false, false);
            TextAnswer rejected = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            rejected.AssertRejected(TextErrors.HostNotReadable);
            world.GrantHost(TextWorld.Caller, true, true, false);
            TextAnswer still = Again(world, TextWorld.Caller, rejected.Id);
            still.AssertRejected(TextErrors.HostNotReadable);
            Assert.Null(still.Row[TextColumns.Markdown]);

            // A kind whose result is stored: the retrieve delivers what is stored, whatever happened since.
            TextAnswer saved = world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 6));
            saved.AssertDone();
            world.SaveHost("anders", TextWorld.Other, world.Now);
            TextAnswer same = Again(world, TextWorld.Caller, saved.Id);
            Assert.Equal(saved.ResultText, same.ResultText);
            Assert.True(same.Result["matchesStored"].AsBool());
            foreach (string call in world.Platform.LastCalls)
            {
                Assert.True(call == "rows.query by id top=1", "a stored result led to: " + call);
            }
        }

        [Fact]
        public void a_retrieve_can_end_as_a_rejection_and_the_stored_row_stays_done()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            answer.AssertDone();
            string before = world.Platform.Fingerprint();

            Action<string> rejectedWith = code =>
            {
                TextAnswer now = Again(world, TextWorld.Caller, answer.Id);
                now.AssertRejected(code);
                Assert.Null(now.ResultText);
                Assert.Null(now.Row[TextColumns.Markdown]);
                Assert.Equal(before, world.Platform.Fingerprint());
                Assert.Equal(RequestStatuses.Done, world.Platform.Row(answer.Id).Values.Number(TextColumns.RequestStatus));
                Assert.False(world.Platform.Row(answer.Id).Values.Has(TextColumns.ErrorCode));
            };

            // The right to read was taken away between create and retrieve.
            world.GrantHost(TextWorld.Caller, false, false, false);
            rejectedWith(TextErrors.HostNotReadable);

            // The privilege is there, the record is not readable.
            world.GrantHost(TextWorld.Caller, true, true, false);
            world.Record.Readers.Remove(TextWorld.Caller);
            rejectedWith(TextErrors.HostNotReadable);
            world.Record.Readers.Add(TextWorld.Caller);

            // The column was switched off.
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            world.Platform.RemoveRow(settings.Id);
            before = world.Platform.Fingerprint();
            rejectedWith(TextErrors.ColumnNotEnabled);
        }

        [Fact]
        public void a_retrieve_after_the_column_was_secured_delivers_no_markdown()
        {
            // The request was sent while the column was open to everybody. Then it was
            // secured, and the answer is fetched while the metadata are still remembered.
            var world = new TextWorld();
            world.FieldState(TextWorld.Markdown, TextWorld.Plain, 3);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal(TextWorld.Markdown, answer.Row.Text(TextColumns.Markdown));

            world.Account.Columns[TextWorld.Field].Secured = true;
            world.Platform.Advance(TimeSpan.FromSeconds(1));
            Assert.True(TimeSpan.FromSeconds(1) < HostMetadataCache.Lifetime);
            string before = world.Platform.Fingerprint();
            foreach (bool mayReadTheColumn in new[] { false, true })
            {
                // Without the right the host column comes back empty, and the version would
                // look like one of an older text. With write access that one is delivered.
                if (mayReadTheColumn)
                {
                    world.Account.Columns[TextWorld.Field].Readers.Add(TextWorld.Caller);
                }

                TextAnswer after = Again(world, TextWorld.Caller, answer.Id);
                after.AssertRejected(TextErrors.ColumnNotSupported);
                Assert.False(after.Row.Has(TextColumns.Markdown));
                Assert.False(after.Row.Has(TextColumns.Data));
                Assert.Contains("metadata.query account|description", world.Platform.LastCalls);
                Assert.DoesNotContain(world.Platform.LastCalls, call => call.StartsWith("hosts.query", StringComparison.Ordinal));
            }

            Assert.Equal(before, world.Platform.Fingerprint());

            // The column is open again: the same row answers again.
            world.Account.Columns[TextWorld.Field].Secured = false;
            Assert.Equal(TextWorld.Markdown, Again(world, TextWorld.Caller, answer.Id).Row.Text(TextColumns.Markdown));
        }

        [Fact]
        public void the_settings_are_delivered_with_the_support_as_it_is_remembered()
        {
            // They hold nothing of the field, so five minutes do no harm.
            var world = new TextWorld();
            TextAnswer answer = world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead));
            Assert.True(answer.Result["enabled"].AsBool());

            world.Account.Columns[TextWorld.Field].Secured = true;
            world.Platform.Advance(HostMetadataCache.Lifetime - TimeSpan.FromSeconds(1));
            Assert.True(Again(world, TextWorld.Caller, answer.Id).Result["enabled"].AsBool());
            Assert.DoesNotContain("metadata.query account|description", world.Platform.LastCalls);

            world.Platform.Advance(TimeSpan.FromSeconds(1));
            Assert.False(Again(world, TextWorld.Caller, answer.Id).Result["enabled"].AsBool());
            Assert.Contains("metadata.query account|description", world.Platform.LastCalls);
        }

        [Fact]
        public void only_the_columns_the_retrieve_asks_for_are_set()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            TextAnswer answer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));

            RowValues status = world.Platform.Retrieve(TextWorld.Caller, answer.Id, TextColumns.RequestStatus);
            Assert.Equal(RequestStatuses.Done, status.Number(TextColumns.RequestStatus));
            Assert.False(status.Contains(TextColumns.Result));
            Assert.False(status.Contains(TextColumns.Markdown));

            RowValues result = world.Platform.Retrieve(TextWorld.Caller, answer.Id, TextColumns.RequestStatus, TextColumns.Result);
            Assert.True(result.Has(TextColumns.Result));
            Assert.False(result.Contains(TextColumns.Markdown));

            RowValues markdown = world.Platform.Retrieve(TextWorld.Caller, answer.Id, TextColumns.Markdown);
            Assert.Equal("Fassung", markdown[TextColumns.Markdown]);
            Assert.False(markdown.Contains(TextColumns.Result));
            Assert.False(markdown.Contains(TextColumns.RequestStatus));

            // A rejection at retrieve sets status and code only where they were asked for.
            world.GrantHost(TextWorld.Caller, false, false, false);
            RowValues onlyResult = world.Platform.Retrieve(TextWorld.Caller, answer.Id, TextColumns.Result);
            Assert.False(onlyResult.Has(TextColumns.Result));
            Assert.False(onlyResult.Contains(TextColumns.RequestStatus));
            Assert.False(onlyResult.Contains(TextColumns.ErrorCode));
            RowValues all = world.Platform.Retrieve(TextWorld.Caller, answer.Id);
            Assert.Equal(RequestStatuses.Rejected, all.Number(TextColumns.RequestStatus));
            Assert.Equal(TextErrors.HostNotReadable, all.Text(TextColumns.ErrorCode));
        }

        [Fact]
        public void rows_that_are_no_request_pass_the_result_step_untouched()
        {
            var world = new TextWorld();
            world.FieldState("Fassung", TextWorld.Plain, 3);
            foreach (FakeRow row in world.Platform.Rows)
            {
                StepCall call = FakePlatform.Call("Retrieve", 40, FakePlatform.SystemUserId);
                call.Delivered = new RowValues().Set(TextColumns.Key, row.Key);
                call.DeliveredId = row.Id;
                StepReport report = world.Platform.Step(call);
                Assert.Null(report.RequestKind);
                Assert.Equal(1, call.Delivered.Count);
            }

            // A retrieve that delivered nothing, and one of a row that does not exist.
            StepCall nothing = FakePlatform.Call("Retrieve", 40, TextWorld.Caller);
            Assert.Null(world.Platform.Step(nothing).RequestKind);
            StepCall gone = FakePlatform.Call("Retrieve", 40, TextWorld.Caller);
            gone.Delivered = new RowValues();
            gone.DeliveredId = Guid.NewGuid();
            Assert.Null(world.Platform.Step(gone).RequestKind);
            Assert.Equal(0, gone.Delivered.Count);
        }

        [Fact]
        public void a_stale_version_is_withheld_from_somebody_who_may_only_read()
        {
            var world = new TextWorld();
            world.GrantHost(TextWorld.Other, true, false, false);
            world.FieldState("**geheimer** alter Text", "geheimer alter Text", 3);

            TextAnswer reader = world.Send(TextWorld.Other, world.RecordRequest(RequestKinds.FieldRead));
            reader.AssertDone();
            Assert.Equal("stale", reader.Result["state"].AsString());
            Assert.True(reader.Result["withheld"].AsBool());
            Assert.Null(reader.Row[TextColumns.Markdown]);
            Assert.DoesNotContain("geheim", reader.ResultText);
            var fields = new List<string>();
            foreach (KeyValuePair<string, TestJson> member in reader.Result.Members)
            {
                fields.Add(member.Key);
            }

            Assert.Equal(new[] { "state", "storedHash", "withheld" }, fields);

            // The create marked the version; from then on it lives seven days.
            Assert.Equal(world.Now, world.FieldStateRow().Values.Time(TextColumns.StaleSince));
            world.Platform.Advance(TimeSpan.FromDays(TextLimits.StaleVersionDays));
            TextAnswer writer = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("stale", writer.Result["state"].AsString());
            Assert.Equal("**geheimer** alter Text", writer.Row[TextColumns.Markdown]);
            Assert.Equal(world.Now.AddDays(-TextLimits.StaleVersionDays), world.FieldStateRow().Values.Time(TextColumns.StaleSince));

            world.Platform.Advance(TimeSpan.FromSeconds(1));
            TextAnswer late = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("none", late.Result["state"].AsString());
            Assert.Null(late.Row[TextColumns.Markdown]);

            // The field gets its old text back: the mark is taken off again.
            world.Record.Text[TextWorld.Field] = "geheimer alter Text";
            TextAnswer back = world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead));
            Assert.Equal("current", back.Result["state"].AsString());
            Assert.False(world.FieldStateRow().Values.Has(TextColumns.StaleSince));
        }

        [Fact]
        public void a_planted_field_state_is_never_delivered()
        {
            var world = new TextWorld();
            world.FieldState("<script>alert(1)</script>", TextWorld.Plain, 9, owner: TextWorld.Caller);

            foreach (Guid reader in new[] { TextWorld.Caller, TextWorld.Admin })
            {
                world.GrantHost(reader, true, true, false);
                TextAnswer answer = world.Send(reader, world.RecordRequest(RequestKinds.FieldRead));
                answer.AssertDone();
                Assert.Equal("none", answer.Result["state"].AsString());
                Assert.Equal(0, answer.Result["version"].AsInt());
                Assert.Null(answer.Row[TextColumns.Markdown]);
            }
        }
    }
}
