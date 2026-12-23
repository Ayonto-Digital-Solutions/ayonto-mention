using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// What the plug-in does where the platform could behave otherwise than the contract
    /// assumes. None of these tests says how the platform behaves: that is for the
    /// checklist of the target environment. They say what depends on the answer, and that
    /// the plug-in fails closed where it can.
    /// </summary>
    public sealed class TextPlatformAssumptionTests
    {
        // ---- which fault of a write is the expected conflict (§6.10) -----------------------

        [Theory]
        [InlineData(RowWrite.Create, RowConflicts.KeyTaken, true)]
        [InlineData(RowWrite.Create, RowConflicts.DuplicateRecord, true)]
        [InlineData(RowWrite.Create, RowConflicts.VersionMismatch, false)]
        [InlineData(RowWrite.Create, RowConflicts.RowGone, false)]
        [InlineData(RowWrite.Update, RowConflicts.VersionMismatch, true)]
        [InlineData(RowWrite.Update, RowConflicts.RowGone, true)]
        [InlineData(RowWrite.Update, RowConflicts.KeyTaken, false)]
        [InlineData(RowWrite.Update, RowConflicts.DuplicateRecord, false)]
        [InlineData(RowWrite.Delete, RowConflicts.VersionMismatch, true)]
        [InlineData(RowWrite.Delete, RowConflicts.RowGone, true)]
        [InlineData(RowWrite.Delete, RowConflicts.KeyTaken, false)]
        [InlineData(RowWrite.Delete, RowConflicts.DuplicateRecord, false)]
        [InlineData(RowWrite.Create, 0, false)]
        [InlineData(RowWrite.Update, 0, false)]
        [InlineData(RowWrite.Delete, 0, false)]
        [InlineData(RowWrite.Create, -2147220891, false)]
        [InlineData(RowWrite.Update, -2147220891, false)]
        [InlineData(RowWrite.Delete, -2147220891, false)]
        [InlineData((RowWrite)7, RowConflicts.VersionMismatch, false)]
        public void a_fault_is_the_expected_conflict_only_for_the_write_it_belongs_to(RowWrite write, int code, bool expected)
        {
            Assert.Equal(expected, RowConflicts.IsExpected(write, code));
        }

        [Fact]
        public void the_four_codes_are_the_ones_the_platform_documents()
        {
            // https://learn.microsoft.com/power-apps/developer/data-platform/reference/web-service-error-codes
            Assert.Equal(unchecked((int)0x80060882), RowConflicts.VersionMismatch);
            Assert.Equal(unchecked((int)0x80040217), RowConflicts.RowGone);
            Assert.Equal(unchecked((int)0x80060892), RowConflicts.KeyTaken);
            Assert.Equal(unchecked((int)0x80040237), RowConflicts.DuplicateRecord);
        }

        // ---- a row that comes without a row version ----------------------------------------

        [Fact]
        public void a_row_delivered_without_a_row_version_is_never_written_unchecked()
        {
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.SaveDraft("erste Fassung", TextWorld.Plain)).AssertDone();
            world.Platform.DeliversRowVersions = false;

            // The second save changes the draft row, and that write depends on its version.
            string before = world.Platform.Fingerprint();
            FakeRequestError save = world.Refused(TextWorld.Caller, world.SaveDraft("zweite Fassung", TextWorld.Plain, 2));
            Assert.Equal(TextErrors.Internal, save.PluginCode);
            Assert.IsType<RowVersionMissingException>(save.InnerException.InnerException);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Equal("erste Fassung", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));

            // The same for the settings row, and for the draft a commit would delete.
            FakeRequestError settings = world.Refused(TextWorld.Admin, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":9}}"));
            Assert.Equal(TextErrors.Internal, settings.PluginCode);
            world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now);
            FakeRequestError commit = world.Refused(TextWorld.Caller, world.Commit());
            Assert.Equal(TextErrors.Internal, commit.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());

            // The only write that names no version is the locking one, and it goes to the
            // usage row or to the lock row of the clean-up.
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("rows.update ", StringComparison.Ordinal) && call.EndsWith(" without version", StringComparison.Ordinal))
                {
                    Assert.StartsWith("rows.update " + FakePlatform.KindName(RowKinds.Usage) + " ", call);
                }
            }

            // What needs no version still works: a read, and a first save at another column,
            // which creates its draft and writes the usage row the locking way.
            world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).AssertDone();
            world.Account.AddColumn("notes");
            world.Platform.AddRow(
                RowKinds.Settings,
                TextKeys.Settings(TextWorld.Table, "notes"),
                FakePlatform.SystemUserId,
                new RowValues()
                    .Set(TextColumns.RecordTable, TextWorld.Table)
                    .Set(TextColumns.SourceField, "notes")
                    .Set(TextColumns.Version, 1)
                    .Set(TextColumns.Data, "{\"enabled\":true}"));
            int usage = world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size).Value;
            world.Record.Text["notes"] = TextWorld.Plain;
            world.Send(
                TextWorld.Caller,
                world.SaveDraft("an anderer Spalte", TextWorld.Plain).Set(TextColumns.SourceField, "notes")).AssertDone();
            Assert.True(world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size).Value > usage);
            Assert.Contains(
                "rows.update " + FakePlatform.KindName(RowKinds.Usage) + " " + world.UsageRow(TextWorld.Caller).Key + " without version",
                world.Platform.AllCalls);
        }

        [Fact]
        public void the_model_refuses_a_checked_write_that_names_no_version()
        {
            var world = new TextWorld();
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            foreach (string version in new[] { null, string.Empty })
            {
                Assert.Throws<InvalidOperationException>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                {
                    services.Rows.Update(settings.Id, new RowValues().Set(TextColumns.Version, 2), version);
                    return true;
                }));
                Assert.Throws<InvalidOperationException>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                {
                    services.Rows.Delete(settings.Id, version);
                    return true;
                }));
            }

            Assert.Equal(1, world.Platform.Row(settings.Id).Values.Number(TextColumns.Version));
        }

        // ---- the marker of the plug-in's own writes (§6.4, checklist 7.3) ------------------

        [Fact]
        public void if_the_marker_showed_only_after_the_step_no_request_could_write_and_none_would_write_wrongly()
        {
            // The marker is set in the step that then writes. Whether the contexts of those
            // writes see a variable of a step that has not returned yet, only the target
            // environment can say. If they did not, the guard would take the plug-in's own
            // writes for foreign ones and refuse them: every request that writes ends as
            // `INTERNAL`, and nothing is stored. Nothing passes that should not.
            var world = new TextWorld();
            world.Platform.MarkerShowsAfterTheStep = true;
            string before = world.Platform.Fingerprint();

            FakeRequestError save = world.Refused(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain));
            Assert.Equal(TextErrors.Internal, save.PluginCode);
            FakeRequestError settings = world.Refused(TextWorld.Admin, world.SaveSettings("{\"enabled\":false}"));
            Assert.Equal(TextErrors.Internal, settings.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());

            // The steps said so, for the writes of the plug-in itself.
            Assert.Contains("ayonto_text step=" + StepSpecs.Guard + " code=" + TextErrors.ProtocolCaller + " ms=0", world.Platform.Trace);
            Assert.Contains("ayonto_text step=" + StepSpecs.WriteProtection + " code=" + TextErrors.ProtocolWrite + " ms=0", world.Platform.Trace);

            // A request that writes nothing is not touched by it.
            world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).AssertDone();
            world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();

            // And with the marker showing at once, the same requests write.
            world.Platform.MarkerShowsAfterTheStep = false;
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain)).AssertDone();
            Assert.NotNull(world.DraftRow(TextWorld.Caller));
        }

        // ---- several rows in one call (§6.4 rule 7, checklist 7.15) ------------------------

        [Fact]
        public void if_a_call_stored_its_rows_only_after_processing_all_of_them_the_limit_would_give_way_by_the_size_of_the_call()
        {
            // The second count in the processing step sees the rows of the same call only
            // if the platform stores each row before it processes the next. If it processed
            // all of them first, each row would see the same number, and a call could pass
            // the limit by its own size less one. The contract states the first as a fact;
            // the checklist has it as an open point.
            var world = new TextWorld();
            for (int index = 0; index < TextLimits.OpenRequestsPerUser - 2; index++)
            {
                world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
            }

            Func<List<RowValues>> three = () => new List<RowValues>
            {
                world.ColumnRequest(RequestKinds.SettingsRead),
                world.ColumnRequest(RequestKinds.SettingsRead),
                world.ColumnRequest(RequestKinds.SettingsRead),
            };

            // As the contract assumes: the third row is one too many, and the call fails whole.
            string before = world.Platform.Fingerprint();
            FakeRequestError error = Assert.Throws<FakeRequestError>(() => world.Platform.CreateMany(TextWorld.Caller, three()));
            Assert.Equal(TextErrors.LimitRequests, error.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());

            // The other order: all three pass, and the user holds one row more than the limit.
            world.Platform.ProcessesAllRowsBeforeStoring = true;
            IReadOnlyList<Guid> ids = world.Platform.CreateMany(TextWorld.Caller, three());
            Assert.Equal(3, ids.Count);
            int open = 0;
            foreach (FakeRow row in world.Platform.Rows)
            {
                if (row.Kind == RowKinds.Request && row.OwnerId == TextWorld.Caller)
                {
                    open++;
                }
            }

            Assert.Equal(TextLimits.OpenRequestsPerUser + 1, open);

            // The next call is refused by the guard again: the limit gives way once, not for good.
            Assert.Equal(TextErrors.LimitRequests, world.Refused(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).PluginCode);
        }

        // ---- the page a query asks for ------------------------------------------------------

        [Fact]
        public void the_model_refuses_a_query_that_asks_for_more_rows_than_the_platform_delivers_at_once()
        {
            var world = new TextWorld();
            Func<int, Exception> ask = most => Record.Exception(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                services.Rows.Query(new RowQuery
                {
                    Key = TextKeys.Settings(TextWorld.Table, TextWorld.Field),
                    Most = most,
                    Columns = new[] { TextColumns.Key },
                });
                return true;
            }));

            Assert.Null(ask(1));
            Assert.Null(ask(FakePlatform.MostRowsOfAQuery));
            Assert.IsType<InvalidOperationException>(ask(FakePlatform.MostRowsOfAQuery + 1));
            Assert.IsType<InvalidOperationException>(ask(0));
            Assert.Equal(TextLimits.CleanupScanRowsPerCall, FakePlatform.MostRowsOfAQuery);
        }
    }
}
