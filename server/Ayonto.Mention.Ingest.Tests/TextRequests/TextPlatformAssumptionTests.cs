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
            world.Platform.DeliversVersionNumbers = false;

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
        public void the_version_number_stands_in_for_a_row_version_that_is_empty()
        {
            Assert.Equal("4711", TextRow.VersionFrom("4711", null));
            Assert.Equal("4711", TextRow.VersionFrom("4711", 12L));
            Assert.Equal("12", TextRow.VersionFrom(null, 12L));
            Assert.Equal("12", TextRow.VersionFrom(string.Empty, 12L));
            Assert.Equal("9223372036854775807", TextRow.VersionFrom(null, long.MaxValue));

            // Neither is there, or something that is no row version.
            foreach (object other in new object[] { null, "12", 12, 12.0, new DateTime(2026, 12, 23, 0, 0, 0, DateTimeKind.Utc) })
            {
                Assert.Null(TextRow.VersionFrom(null, other));
                Assert.Null(TextRow.VersionFrom(string.Empty, other));
            }

            // The adapter asks for the column in every query and hands both on.
            string rows = TestData.IngestSources()["PlatformTextRows.cs"];
            Assert.Contains("private const string VersionNumber = \"versionnumber\";", rows);
            Assert.Contains("new ColumnSet(TextColumns.Owner, CreatedBy, CreatedOn, VersionNumber)", rows);
            Assert.Contains("entity.Attributes.TryGetValue(VersionNumber, out versionNumber);", rows);
            Assert.Contains("TextRow.VersionFrom(entity.RowVersion, versionNumber),", rows);
        }

        [Fact]
        public void the_row_adapter_passes_on_every_part_of_a_query()
        {
            // The adapter is compiled only with the SDK. A filter it forgets would deliver
            // too many rows there and none too many here.
            string rows = TestData.IngestSources()["PlatformTextRows.cs"];
            var parts = typeof(RowQuery).GetProperties();
            Assert.True(parts.Length >= 10, "only " + parts.Length + " parts");
            foreach (System.Reflection.PropertyInfo part in parts)
            {
                Assert.True(rows.Contains("query." + part.Name), "the adapter does not look at " + part.Name);
                if (part.PropertyType.Namespace != typeof(RowQuery).Namespace || part.PropertyType.IsEnum)
                {
                    continue;
                }

                // A condition of several parts: each of them.
                foreach (System.Reflection.PropertyInfo inner in part.PropertyType.GetProperties())
                {
                    string name = part.Name + "." + inner.Name;
                    Assert.True(rows.Contains("query." + name), "the adapter does not look at " + name);
                }
            }

            // On which side of its limit a moment lies: as in the model.
            Assert.Contains("TextColumns.ExpiresOn, ConditionOperator.GreaterThan, query.ExpiresAfter", rows);
            Assert.Contains("TextColumns.DeliveryRequestedOn, ConditionOperator.LessThan, query.ToRequestAgain.RequestedBefore", rows);
            Assert.Matches("TextColumns\\.DeliveryRequestedOn,\\s+ConditionOperator\\.GreaterThan,\\s+query\\.DeliveryRequestedAfter", rows);
        }

        [Fact]
        public void a_query_for_the_status_of_a_share_delivers_the_mentions_with_that_status()
        {
            var world = new TextWorld();
            foreach (int status in new[] { ShareStatuses.None, ShareStatuses.Pending, ShareStatuses.Granted, ShareStatuses.Denied })
            {
                world.Platform.AddRow(
                    RowKinds.Mention,
                    "m|share|" + status,
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.ShareStatus, status));
            }

            // One without a status has none that could be asked for.
            world.Platform.AddRow(RowKinds.Mention, "m|share|none", FakePlatform.SystemUserId, new RowValues());
            IReadOnlyList<TextRow> found = world.Platform.AsPlugin(TextWorld.Caller, services => services.Rows.Query(new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern("m|"),
                GenuineFor = FakePlatform.SystemUserId,
                ShareStatus = ShareStatuses.Granted,
                Most = SearchSpecs.GrantedShares.Most,
                Columns = new[] { TextColumns.Key },
            }));
            Assert.Equal("m|share|" + ShareStatuses.Granted, Assert.Single(found).Key);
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

        /// <summary>
        /// One request of every available kind, each in a world where it has something to
        /// do, and what comes of it.
        /// </summary>
        private static Dictionary<int, Action<TextWorld>> Requests()
        {
            return new Dictionary<int, Action<TextWorld>>
            {
                [RequestKinds.SettingsRead] = world =>
                {
                    TextAnswer answer = world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead));
                    answer.AssertDone();
                    Assert.True(answer.Result["enabled"].AsBool());
                },
                [RequestKinds.SettingsSave] = world =>
                {
                    world.Send(TextWorld.Admin, world.SaveSettings("{\"enabled\":true,\"mentions\":{\"graceSeconds\":9}}")).AssertDone();
                    Assert.Equal(2, world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Values.Number(TextColumns.Version));
                },
                [RequestKinds.DraftSave] = world =>
                {
                    world.Send(TextWorld.Caller, world.SaveDraft("erste Fassung", TextWorld.Plain)).AssertDone();
                    world.Send(TextWorld.Caller, world.SaveDraft("zweite Fassung", TextWorld.Plain, 2)).AssertDone();
                    Assert.Equal("zweite Fassung", world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
                },
                [RequestKinds.DraftCommit] = world =>
                {
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    world.Send(TextWorld.Caller, world.Commit()).AssertDone();
                    Assert.Equal(TextWorld.Markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));
                    Assert.Null(world.DraftRow(TextWorld.Caller));
                },
                [RequestKinds.DraftBind] = world =>
                {
                    world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, "ein anderer Text");
                    world.Send(TextWorld.Caller, world.Bind()).AssertDone();
                    Assert.Equal(TextWorld.Markdown, world.DraftRow(TextWorld.Caller).Values.Text(TextColumns.Markdown));
                    Assert.Null(world.UnboundDraftRow(TextWorld.Caller));
                },
                [RequestKinds.FieldRead] = world =>
                {
                    // It adopts a draft that was left lying, and marks a version that no longer fits.
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
                    Assert.Equal(TextWorld.Markdown, world.FieldStateRow().Values.Text(TextColumns.Markdown));
                    world.SaveHost("ein anderer Text", TextWorld.Admin, world.Now);
                    world.Send(TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead)).AssertDone();
                    Assert.True(world.FieldStateRow().Values.Has(TextColumns.StaleSince));
                },
                [RequestKinds.MentionRegister] = world =>
                {
                    world.EnableMentions();
                    world.Send(TextWorld.Caller, world.Register(TextWorld.Other)).AssertDone();
                    Assert.Equal(true, world.MentionRow(TextWorld.Other).Values.Flag(TextColumns.EpisodeOpen));
                    Assert.Equal(new[] { world.MentionRow(TextWorld.Other).Id }, world.Platform.DeliveriesRequested);

                    // A version that does not name the person closes the episode a day later.
                    world.Platform.Advance(TimeSpan.FromHours(25));
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    world.Send(TextWorld.Caller, world.Commit()).AssertDone();
                    Assert.Equal(false, world.MentionRow(TextWorld.Other).Values.Flag(TextColumns.EpisodeOpen));
                },
                [RequestKinds.CleanupRun] = world =>
                {
                    world.Draft(TextWorld.Other, "alt", "alt", savedOn: world.Now.AddDays(-2), expiresOn: world.Now.AddMinutes(-1));
                    world.Account.Columns.Remove(TextWorld.Field);
                    world.FieldState(TextWorld.Markdown, TextWorld.Plain, 1);
                    TextAnswer answer = world.Send(TextWorld.Caller, world.Request(RequestKinds.CleanupRun));
                    answer.AssertDone();
                    Assert.Equal(1, answer.Result["deleted"].AsInt());
                    Assert.Equal(1, answer.Result["emptied"].AsInt());
                    Assert.NotNull(world.Platform.RowByKey(CleanupSpecs.LockKey));
                },
            };
        }

        [Theory]
        [InlineData(false, true, false)]
        [InlineData(true, true, false)]
        [InlineData(false, false, false)]
        [InlineData(true, false, false)]
        [InlineData(false, true, true)]
        [InlineData(true, true, true)]
        [InlineData(false, false, true)]
        [InlineData(true, false, true)]
        public void every_request_works_whatever_the_platform_shows_of_variables_versions_and_defaults(
            bool variablesAreCopied,
            bool rowVersionsAreFilled,
            bool defaultsComeBeforeTheGuard)
        {
            // Three things the platform documents nowhere: whether the contexts below a step
            // see a shared variable the step has just set, whether a query of several rows
            // fills the row version property, and whether the default of a column is in the
            // row before the first step runs. None may decide whether a request works.
            Dictionary<int, Action<TextWorld>> requests = Requests();
            foreach (RequestKindSpec kind in RequestKindSpecs.All)
            {
                // Taking back shares needs the accesses of the delivery; its tests have them.
                if (!kind.IsAvailable || kind.Value == RequestKinds.SharesRevoke)
                {
                    continue;
                }

                Assert.True(requests.ContainsKey(kind.Value), kind.Name + " is missing here");
                var world = new TextWorld();
                world.Platform.SharedVariablesAreCopied = variablesAreCopied;
                world.Platform.DeliversRowVersions = rowVersionsAreFilled;
                world.Platform.EntersDefaultsBeforeTheGuard = defaultsComeBeforeTheGuard;
                requests[kind.Value](world);
            }

            Assert.Equal(8, requests.Count);
        }

        [Fact]
        public void the_guard_lets_the_default_of_one_column_pass_and_nothing_else()
        {
            // As the platform would enter it, and as a client could send it: the same.
            var world = new TextWorld();
            world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead).Set(TextColumns.EpisodeOpen, false)).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("a", "a").Set(TextColumns.EpisodeOpen, false)).AssertDone();

            // Any other value in that column is one somebody sent.
            string before = world.Platform.Fingerprint();
            foreach (object value in new object[] { true, 0, 1, "false", ForeignValue.Instance })
            {
                FakeRequestError error = world.Refused(
                    TextWorld.Caller,
                    world.ColumnRequest(RequestKinds.SettingsRead).Set(TextColumns.EpisodeOpen, value));
                Assert.Equal(TextErrors.ProtocolFields, error.PluginCode);
                Assert.EndsWith(" (" + TextColumns.EpisodeOpen + ")", error.PluginDetail, StringComparison.Ordinal);
            }

            // And `false` is tolerated in no other column, of the table or of the platform.
            var allowed = new HashSet<string>(TextRules.RequestClientColumns, StringComparer.Ordinal)
            {
                TextColumns.RecordTable,
                TextColumns.SourceField,
                TextColumns.EpisodeOpen,
            };
            var others = new List<string> { "statecode", "statuscode", "overriddencreatedon", "importsequencenumber" };
            foreach (ColumnSpec column in TextColumns.All)
            {
                if (!allowed.Contains(column.LogicalName))
                {
                    others.Add(column.LogicalName);
                }
            }

            Assert.True(others.Count > 20);
            foreach (string column in others)
            {
                FakeRequestError error = world.Refused(
                    TextWorld.Caller,
                    world.ColumnRequest(RequestKinds.SettingsRead).Set(column, false));
                Assert.Equal(TextErrors.ProtocolFields, error.PluginCode);
                Assert.EndsWith(" (" + column + ")", error.PluginDetail, StringComparison.Ordinal);
            }

            Assert.Equal(before, world.Platform.Fingerprint());
        }

        [Fact]
        public void the_model_enters_the_default_before_the_guard_or_not_at_all()
        {
            foreach (bool before in new[] { false, true })
            {
                var world = new TextWorld();
                world.Platform.EntersDefaultsBeforeTheGuard = before;
                Guid id = world.Send(TextWorld.Caller, world.SaveDraft("a", "a")).Id;
                object expected = before ? (object)false : null;
                Assert.Equal(expected, world.Platform.Row(id).Values[TextColumns.EpisodeOpen]);
                Assert.Equal(expected, world.DraftRow(TextWorld.Caller).Values[TextColumns.EpisodeOpen]);

                // What the caller names himself stays what he named.
                FakeRequestError refused = world.Refused(
                    TextWorld.Caller,
                    world.ColumnRequest(RequestKinds.SettingsRead).Set(TextColumns.EpisodeOpen, true));
                Assert.Equal(TextErrors.ProtocolFields, refused.PluginCode);
            }
        }

        [Fact]
        public void the_model_shows_a_variable_of_a_running_step_in_one_world_and_not_in_the_other()
        {
            foreach (bool copied in new[] { false, true })
            {
                var world = new TextWorld();
                world.Platform.SharedVariablesAreCopied = copied;

                // The processing step alone, without a guard before it that set the marker:
                // its own marker is all there is.
                StepCall alone = FakePlatform.Call("Create", 20, TextWorld.Caller);
                alone.Target = world.SaveDraft(TextWorld.Markdown, TextWorld.Plain);
                if (copied)
                {
                    FakeRequestError refused = Assert.Throws<FakeRequestError>(() => world.Platform.Step(alone));
                    Assert.Equal(TextErrors.Internal, refused.PluginCode);
                    Assert.Null(world.DraftRow(TextWorld.Caller));
                }
                else
                {
                    Assert.Null(world.Platform.Step(alone).Code);
                    Assert.NotNull(world.DraftRow(TextWorld.Caller));
                }
            }
        }

        [Fact]
        public void the_guard_marks_only_a_request_it_let_through_and_none_of_system()
        {
            var world = new TextWorld();
            Func<Guid, RowValues, AncestorStep[], int> marks = (user, target, ancestors) =>
            {
                int count = 0;
                world.Platform.AsPlugin(TextWorld.Caller, services =>
                {
                    StepCall call = FakePlatform.Call("Create", 10, user);
                    call.Target = target;
                    call.Ancestors = ancestors;
                    call.MarkOwnWrites = () => count++;
                    try
                    {
                        TextRequestSteps.Run(call, services, world.Now);
                    }
                    catch (TextProtocolException)
                    {
                        count += 100;
                    }

                    return true;
                });
                return count;
            };
            var none = new AncestorStep[0];

            Assert.Equal(1, marks(TextWorld.Caller, world.SaveDraft("a", "a"), none));
            Assert.Equal(100, marks(TextWorld.Caller, world.SaveDraft("a", "a").Set(TextColumns.Result, "{}"), none));
            Assert.Equal(0, marks(FakePlatform.SystemUserId, world.SaveDraft("a", "a"), none));
            Assert.Equal(0, marks(
                FakePlatform.SystemUserId,
                new RowValues().Set(TextColumns.Kind, RowKinds.Draft),
                new[] { new AncestorStep(TextColumns.Table, true) }));
        }

        [Fact]
        public void a_request_of_system_is_processed_like_any_other()
        {
            // Were the guard to mark it, the processing step would find the marker above
            // itself and SYSTEM as the user, and let the row pass as one of the plug-in's
            // own: unprocessed, and with its content.
            foreach (bool copied in new[] { false, true })
            {
                var world = new TextWorld();
                world.Platform.SharedVariablesAreCopied = copied;
                Guid id = world.Platform.Create(FakePlatform.SystemUserId, world.ColumnRequest(RequestKinds.SettingsRead));
                FakeRow row = world.Platform.Row(id);
                Assert.Equal(RequestStatuses.Done, row.Values.Number(TextColumns.RequestStatus));
                Assert.True(row.Values.Has(TextColumns.ExpiresOn));

                // The price: its writes are recognised by the marker of the processing step
                // alone. If that one does not show while the step runs, nothing is written.
                RowValues cleanUp = world.Request(RequestKinds.CleanupRun);
                if (copied)
                {
                    string before = world.Platform.Fingerprint();
                    Assert.Equal(TextErrors.Internal, world.Refused(FakePlatform.SystemUserId, cleanUp).PluginCode);
                    Assert.Equal(before, world.Platform.Fingerprint());
                }
                else
                {
                    world.Send(FakePlatform.SystemUserId, cleanUp).AssertDone();
                }
            }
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
