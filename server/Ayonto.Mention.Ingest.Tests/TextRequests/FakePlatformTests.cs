using System;
using System.Collections.Generic;
using System.Reflection;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// The model of the organization service itself (contract §6.13). The matrix there
    /// says which points this model has to reproduce; <see cref="Points"/> names for each
    /// of them the tests that hold it, and a test demands an entry for every point.
    ///
    /// The tests below look at the model directly, without the request kinds: a model
    /// that is kinder than the platform would let wrong code pass everywhere else.
    /// </summary>
    public sealed class FakePlatformTests
    {
        private static readonly Dictionary<string, string[]> Points = new Dictionary<string, string[]>(StringComparer.Ordinal)
        {
            {
                "failedServiceCalls",
                new[]
                {
                    "FakePlatformTests.after_the_first_failed_service_call_every_further_one_fails_and_the_call_has_no_effect",
                    "FakePlatformTests.the_conflicts_at_a_service_row_fail_as_conflicts_and_everything_else_as_a_fault",
                    "TextTraceTests.an_expected_conflict_and_an_unexpected_error_have_different_codes",
                    "TextTraceTests.an_unexpected_error_is_named_by_its_type_and_never_by_its_text",
                }
            },
            {
                "settableClock",
                new[]
                {
                    "FakePlatformTests.the_clock_is_the_models_and_no_code_reads_another",
                    "TextGuardTests.a_dead_row_can_be_deleted_from_the_moment_its_expiry_is_reached",
                }
            },
            {
                "pluginInactive",
                new[]
                {
                    "FakePlatformTests.without_the_plug_in_a_create_stores_the_row_as_it_was_sent",
                    "TextResultStepTests.a_row_without_an_expiry_or_without_a_status_is_not_answered",
                }
            },
            {
                "computedAtEveryRetrieve",
                new[]
                {
                    "TextResultStepTests.the_answer_is_worked_out_at_every_retrieve_with_the_state_of_that_moment",
                    "TextResultStepTests.only_the_user_who_created_the_request_gets_an_answer",
                    "TextResultStepTests.a_dead_request_row_is_not_answered_any_more",
                    "TextResultStepTests.the_six_conditions_are_those_of_the_contract",
                }
            },
            {
                "secondCreateFails",
                new[]
                {
                    "TextGuardTests.a_request_under_an_id_that_exists_fails_without_a_code_and_without_an_effect",
                    "FakePlatformTests.an_answer_that_is_lost_is_found_by_the_second_create_and_one_read",
                }
            },
            {
                "limitRequests",
                new[]
                {
                    "TextLimitTests.the_guard_refuses_the_request_above_fifty_open_ones",
                    "TextLimitTests.processing_counts_again_and_sees_the_rows_of_its_own_call",
                }
            },
            {
                "errorForm",
                new[]
                {
                    "TextTraceTests.every_code_arrives_in_the_form_the_control_reads",
                    "FakePlatformTests.an_error_of_the_plug_in_carries_its_text_and_an_error_of_the_platform_does_not",
                }
            },
            {
                "hostRecordsAndRights",
                new[]
                {
                    "FakePlatformTests.host_tables_records_and_rights_are_a_model_and_the_query_runs_as_the_caller",
                    "FakePlatformTests.the_metadata_say_what_the_model_holds",
                }
            },
            {
                "rowsWithOwnerCreatorShares",
                new[]
                {
                    "FakePlatformTests.every_row_has_an_id_an_owner_a_creator_and_shares_and_the_model_gives_the_ids",
                    "TextPlantedRowTests.a_planted_draft_is_no_draft_and_is_replaced_when_its_user_saves",
                    "TextPlantedRowTests.a_planted_settings_row_enables_nothing_and_is_replaced_when_settings_are_saved",
                    "TextPlantedRowTests.a_planted_lock_row_does_not_stop_the_clean_up_and_is_replaced_by_it",
                }
            },
            {
                "searches",
                new[]
                {
                    "FakePlatformTests.a_search_answers_with_filters_order_and_upper_limit",
                    "FakePlatformTests.a_search_reads_an_underscore_as_a_wildcard_and_delivers_only_the_columns_asked_for",
                    "TextAccessPathTests.a_table_name_with_an_underscore_does_not_find_rows_of_a_look_alike_table",
                }
            },
            {
                "cleanupRun",
                new[]
                {
                    "TextCleanupTests.the_first_call_creates_the_lock_row_and_goes_through_every_phase",
                    "TextCleanupTests.a_call_before_the_gap_has_passed_is_skipped_and_writes_nothing",
                    "TextPlantedRowTests.a_planted_lock_row_does_not_stop_the_clean_up_and_is_replaced_by_it",
                    "TextCleanupTests.versions_of_a_table_that_is_gone_and_of_a_protected_column_are_emptied_at_once",
                    "TextCleanupTests.a_phase_with_more_dead_rows_than_its_share_does_not_hold_up_the_others",
                    "TextCleanupTests.a_call_that_fails_in_the_middle_of_a_phase_leaves_state_and_cursor_as_they_were",
                    "TextCleanupTests.if_the_first_call_fails_every_time_there_is_no_lock_row_and_the_administration_learns_it",
                }
            },
            {
                "writeAndDeleteGuard",
                new[]
                {
                    "TextGuardTests.nobody_changes_a_row_not_even_its_owner_or_an_administrator",
                    "TextGuardTests.only_the_own_request_and_dead_rows_can_be_deleted",
                    "FakePlatformTests.a_write_of_the_plug_in_runs_the_steps_again_and_a_refusal_there_fails_the_call",
                }
            },
        };

        [Fact]
        public void every_point_the_matrix_gives_this_model_has_its_tests()
        {
            var named = new HashSet<string>(StringComparer.Ordinal);
            int mine = 0;
            foreach (TestJson point in TestData.Contract["fakes"]["points"].Items)
            {
                string name = point["name"].AsString();
                named.Add(name);
                if (point["organizationService"].AsString() != "yes")
                {
                    // `$select` and the field of the error object belong to the Web API.
                    Assert.False(Points.ContainsKey(name), name + " is not a point of this model");
                    continue;
                }

                mine++;
                Assert.True(Points.ContainsKey(name), "no test is named for point " + point["point"].AsInt() + ", " + name);
                Assert.NotEmpty(Points[name]);
                foreach (string test in Points[name])
                {
                    string[] parts = test.Split('.');
                    Type type = typeof(FakePlatformTests).Assembly.GetType(typeof(FakePlatformTests).Namespace + "." + parts[0]);
                    Assert.True(type != null, "no test class " + parts[0]);
                    MethodInfo method = type.GetMethod(parts[1], BindingFlags.Public | BindingFlags.Instance);
                    Assert.True(method != null, "no test " + test);
                    Assert.True(method.IsDefined(typeof(FactAttribute), true), test + " is no test");
                }
            }

            Assert.Equal(12, mine);
            foreach (string name in Points.Keys)
            {
                Assert.Contains(name, named);
            }
        }

        // ---- point 1: service calls that fail -------------------------------------------------

        [Fact]
        public void after_the_first_failed_service_call_every_further_one_fails_and_the_call_has_no_effect()
        {
            var world = new TextWorld();
            string before = world.Platform.Fingerprint();
            world.Platform.FailWhen = call => call.StartsWith("rights.privilege", StringComparison.Ordinal);
            var later = new List<string>();

            // The code under test swallows the failure and goes on as if nothing had happened.
            FakeRequestError error = Assert.Throws<FakeRequestError>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                services.Rows.Create(new RowValues()
                    .Set(TextColumns.Key, "u|" + TextWorld.Id(TextWorld.Caller) + "|20261222")
                    .Set(TextColumns.Name, "u")
                    .Set(TextColumns.Kind, RowKinds.Usage)
                    .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion));
                try
                {
                    services.Rights.HasPrivilege(TextWorld.Caller, "prvReadaccount");
                }
                catch (FakeFault)
                {
                    later.Add("caught");
                }

                // The condition is gone, and still nothing works any more.
                world.Platform.FailWhen = null;
                foreach (Action call in new Action[]
                {
                    () => services.Rows.Query(new RowQuery { Key = "x|cleanup", Most = 1 }),
                    () => services.Rights.HasPrivilege(TextWorld.Caller, "prvReadaccount"),
                    () => services.Rights.IsActiveUser(TextWorld.Caller),
                    () => services.Metadata.KeyIndexActive(world.Now),
                })
                {
                    try
                    {
                        call();
                        later.Add("worked");
                    }
                    catch (FakeFault)
                    {
                        later.Add("failed");
                    }
                }

                return true;
            }));

            Assert.Equal(new[] { "caught", "failed", "failed", "failed", "failed" }, later);

            // The call ends as an error although the code returned, and what it wrote is gone.
            Assert.Null(error.PluginCode);
            Assert.Equal(before, world.Platform.Fingerprint());
            Assert.Null(world.UsageRow(TextWorld.Caller));

            // The next call is a new transaction.
            Assert.True(world.Platform.AsPlugin(TextWorld.Caller, services => services.Rights.IsActiveUser(TextWorld.Caller)));
        }

        [Fact]
        public void the_conflicts_at_a_service_row_fail_as_conflicts_and_everything_else_as_a_fault()
        {
            var world = new TextWorld();
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));
            Func<Action<TextServices>, Exception> failure = work =>
            {
                Exception caught = null;
                Assert.Throws<FakeRequestError>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                {
                    try
                    {
                        work(services);
                    }
                    catch (Exception thrown)
                    {
                        caught = thrown;
                    }

                    return true;
                }));
                return caught;
            };
            var gone = new Guid("7e000000-0000-4000-8000-000000000001");

            // A service row that changed since the read, is gone, or whose key is taken.
            Assert.IsType<RowConflictException>(failure(s => s.Rows.Update(settings.Id, new RowValues().Set(TextColumns.Version, 2), "0")));
            Assert.IsType<RowConflictException>(failure(s => s.Rows.UpdateLocking(gone, new RowValues().Set(TextColumns.Version, 2))));
            Assert.IsType<RowConflictException>(failure(s => s.Rows.Delete(gone, "0")));
            Assert.IsType<RowConflictException>(failure(s => s.Rows.Delete(settings.Id, "0")));
            Assert.IsType<RowConflictException>(failure(s => s.Rows.Create(new RowValues()
                .Set(TextColumns.Key, settings.Key.ToUpperInvariant())
                .Set(TextColumns.Name, "s")
                .Set(TextColumns.Kind, RowKinds.Settings)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion))));

            // Everything else: a fault of the platform.
            var column = new HostColumn { Table = TextWorld.Table, Column = TextWorld.Field };
            Assert.IsType<FakeFault>(failure(s => s.Rights.Access(TextWorld.Caller, column, "dddddddd-dddd-4ddd-8ddd-dddddddddddd")));
            Assert.IsType<FakeFault>(failure(s => s.Rights.HasPrivilege(new Guid("7e000000-0000-4000-8000-000000000002"), "prvReadaccount")));
            Assert.IsType<FakeFault>(failure(s => s.Hosts.Find(new HostColumn { Table = "nosuchtable", Column = "x" }, TextWorld.RecordId, null)));
            Assert.IsType<FakeFault>(failure(s => s.Hosts.Find(column, TextWorld.RecordId, TextWorld.Stranger)));

            // None of it changed anything.
            Assert.Equal(settings.Version, world.Platform.Row(settings.Id).Version);
        }

        // ---- point 2: the clock ----------------------------------------------------------------

        [Fact]
        public void the_clock_is_the_models_and_no_code_reads_another()
        {
            var world = new TextWorld();
            Assert.Equal(TextWorld.Start, world.Platform.Now);
            Assert.Equal(DateTimeKind.Utc, world.Platform.Now.Kind);

            // Every time a request writes is the one value the model hands to the step.
            world.Platform.Now = new DateTime(2031, 2, 3, 4, 5, 6, DateTimeKind.Utc);
            TextAnswer saved = world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, "anders"));
            saved.AssertDone();
            Assert.Equal(world.Platform.Now, world.DraftRow(TextWorld.Caller).Values.Time(TextColumns.SavedOn));
            Assert.Equal(world.Platform.Now.AddMinutes(TextLimits.RequestTtlMinutes), world.Platform.Row(saved.Id).Values.Time(TextColumns.ExpiresOn));
            Assert.Equal(world.Platform.Now, world.Platform.Row(saved.Id).CreatedOn);
            world.Platform.Advance(TimeSpan.FromDays(400));
            Assert.Equal(new DateTime(2032, 3, 9, 4, 5, 6, DateTimeKind.Utc), world.Platform.Now);

            // The core gets the time as a parameter: only the shell reads a clock, once per step.
            int readers = 0;
            foreach (KeyValuePair<string, string> source in TestData.IngestSources())
            {
                bool reads = source.Value.Contains("DateTime.UtcNow")
                    || source.Value.Contains("DateTime.Now")
                    || source.Value.Contains("DateTimeOffset.")
                    || source.Value.Contains("Stopwatch")
                    || source.Value.Contains("Environment.TickCount");
                bool mine = source.Value.Contains("namespace Ayonto.Mention.Ingest.TextRequests")
                    || source.Key == "TextRequestPlugin.cs";
                if (reads && mine)
                {
                    readers++;
                    Assert.Equal("TextRequestPlugin.cs", source.Key);
                }
            }

            Assert.Equal(1, readers);
        }

        // ---- point 3: the plug-in is not active ---------------------------------------------------

        [Fact]
        public void without_the_plug_in_a_create_stores_the_row_as_it_was_sent()
        {
            var world = new TextWorld();
            world.Platform.PluginActive = false;
            RowValues request = world.SaveDraft("**Text**", "Text");
            Guid id = world.Platform.Create(TextWorld.Caller, request);
            Assert.Empty(world.Platform.LastCalls);

            // No status, no expiry, inputs not emptied; and a retrieve delivers it so.
            RowValues stored = world.Platform.Retrieve(TextWorld.Caller, id);
            Assert.False(stored.Has(TextColumns.RequestStatus));
            Assert.False(stored.Has(TextColumns.ExpiresOn));
            Assert.False(stored.Has(TextColumns.Result));
            Assert.Equal("**Text**", stored.Text(TextColumns.Markdown));
            Assert.Equal(request.Text(TextColumns.Data), stored.Text(TextColumns.Data));
            Assert.Null(world.DraftRow(TextWorld.Caller));
            Assert.Empty(world.Platform.Trace);

            // Nothing guards the table either: this is how a row gets planted.
            Guid planted = world.Platform.Create(TextWorld.Caller, new RowValues()
                .Set(TextColumns.Key, "x|cleanup")
                .Set(TextColumns.Name, "x")
                .Set(TextColumns.Kind, RowKinds.Maintenance)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion));
            Assert.Equal(TextWorld.Caller, world.Platform.Row(planted).OwnerId);
            Assert.Equal(TextWorld.Caller, world.Platform.Row(planted).CreatedBy);

            // The privileges of the roles hold all the same: only the administration has Write.
            Assert.Throws<FakeRequestError>(() => world.Platform.Update(
                TextWorld.Caller, id, new RowValues().Set(TextColumns.Markdown, "geändert")));
            Guid own = world.Platform.Create(TextWorld.Admin, world.ColumnRequest(RequestKinds.SettingsRead));
            world.Platform.Update(TextWorld.Admin, own, new RowValues().Set(TextColumns.Markdown, "geändert"));
            Assert.Equal("geändert", world.Platform.Row(own).Values.Text(TextColumns.Markdown));
            Assert.Throws<FakeRequestError>(() => world.Platform.Update(
                TextWorld.Admin, id, new RowValues().Set(TextColumns.Markdown, "fremd")));
        }

        // ---- points 5 and 7: the second create, and the form of an error -----------------------------

        [Fact]
        public void an_answer_that_is_lost_is_found_by_the_second_create_and_one_read()
        {
            // The server did its work, the answer did not arrive. The control sends the same
            // request again: that fails without a code of the plug-in, and one read finds the row.
            var world = new TextWorld();
            RowValues request = world.SaveDraft(TextWorld.Markdown, "anders");
            Guid id = world.Platform.Create(TextWorld.Caller, request);
            string before = world.Platform.Fingerprint();

            FakeRequestError second = Assert.Throws<FakeRequestError>(() => world.Platform.Create(TextWorld.Caller, request));
            Assert.Null(second.PluginCode);
            Assert.DoesNotContain("AYONTO_TEXT", second.Message);
            Assert.Equal(before, world.Platform.Fingerprint());

            RowValues row = world.Platform.Retrieve(TextWorld.Caller, id);
            Assert.Equal(RequestStatuses.Done, row.Number(TextColumns.RequestStatus));
            Assert.Equal(1, world.DraftRow(TextWorld.Caller).Values.Number(TextColumns.Sequence));

            // The same id under which another user has a row: the same error, and no look at that row.
            FakeRequestError foreign = Assert.Throws<FakeRequestError>(() => world.Platform.Create(TextWorld.Other, request));
            Assert.Null(foreign.PluginCode);
            Assert.Throws<FakeRequestError>(() => world.Platform.Retrieve(TextWorld.Other, id));
        }

        [Fact]
        public void an_error_of_the_plug_in_carries_its_text_and_an_error_of_the_platform_does_not()
        {
            var world = new TextWorld();

            // The plug-in: its text stands in the message, with words of the platform before and behind.
            FakeRequestError refused = world.Refused(
                TextWorld.Caller, world.RecordRequest(RequestKinds.FieldRead).Set(TextColumns.Markdown, "x"));
            Assert.Equal(TextErrors.ProtocolFields, refused.PluginCode);
            int at = refused.Message.IndexOf("AYONTO_TEXT|PROTOCOL_FIELDS|", StringComparison.Ordinal);
            Assert.True(at > 0, "the text of the plug-in stands at the very beginning");
            Assert.EndsWith("ISV code aborted the operation.", refused.Message);
            Assert.Equal(TextProtocolException.Describe(TextErrors.ProtocolFields) + " (ayonto_markdown)", refused.PluginDetail);
            Assert.IsType<TextProtocolException>(refused.InnerException);

            // The platform: a user without the role, a row that is not there, a user who may not read it.
            var noRole = new Guid("7e000000-0000-4000-8000-000000000003");
            world.Platform.AddUser(noRole, role: false);
            Guid id = world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).Id;
            foreach (Action call in new Action[]
            {
                () => world.Platform.Create(noRole, world.ColumnRequest(RequestKinds.SettingsRead)),
                () => world.Platform.Retrieve(TextWorld.Caller, new Guid("7e000000-0000-4000-8000-000000000004")),
                () => world.Platform.Retrieve(TextWorld.Other, id),
                () => world.Platform.Create(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead).Set("ayonto_nosuchcolumn", "x")
                    .Set(TextColumns.SchemaVersion, null)),
            })
            {
                FakeRequestError error = Assert.Throws<FakeRequestError>(call);
                if (error.PluginCode == null)
                {
                    Assert.DoesNotContain("AYONTO_TEXT", error.Message);
                    Assert.IsType<FakeFault>(error.InnerException);
                }
                else
                {
                    // The guard runs before the platform looks at the attributes.
                    Assert.Equal(TextErrors.ProtocolVersion, error.PluginCode);
                }
            }
        }

        // ---- point 8: host records and rights --------------------------------------------------------

        [Fact]
        public void host_tables_records_and_rights_are_a_model_and_the_query_runs_as_the_caller()
        {
            var world = new TextWorld();
            var column = new HostColumn { Table = TextWorld.Table, Column = TextWorld.Field };
            var inactive = new Guid("7e000000-0000-4000-8000-000000000005");
            world.Platform.AddUser(inactive).Active = false;
            world.GrantHost(TextWorld.Other, true, false, false);
            world.SaveHost("Geändert", TextWorld.Other, world.Now.AddMinutes(-3));

            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                // The record with its text and the four audit values.
                HostRecord asSystem = services.Hosts.Find(column, TextWorld.RecordId, null);
                Assert.Equal("Geändert", asSystem.PlainText);
                Assert.Equal(world.Record.CreatedBy, asSystem.CreatedBy);
                Assert.Equal(world.Record.CreatedOn, asSystem.CreatedOn);
                Assert.Equal(TextWorld.Other, asSystem.ModifiedBy);
                Assert.Equal(world.Now.AddMinutes(-3), asSystem.ModifiedOn);

                // As the caller: with read access the same; no record under another id.
                Assert.Equal("Geändert", services.Hosts.Find(column, TextWorld.RecordId, TextWorld.Caller).PlainText);
                Assert.Null(services.Hosts.Find(column, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", TextWorld.Caller));
                Assert.Null(services.Hosts.Find(column, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", null));

                // Privileges per table and access per record are two things.
                Assert.True(services.Rights.HasPrivilege(TextWorld.Caller, "prvReadaccount"));
                Assert.True(services.Rights.HasPrivilege(TextWorld.Caller, "prvWriteaccount"));
                Assert.False(services.Rights.HasPrivilege(TextWorld.Other, "prvWriteaccount"));
                Assert.False(services.Rights.HasPrivilege(TextWorld.Stranger, "prvReadaccount"));
                Assert.False(services.Rights.HasPrivilege(TextWorld.Caller, "prvReadcontact"));
                RecordAccess caller = services.Rights.Access(TextWorld.Caller, column, TextWorld.RecordId);
                Assert.True(caller.Read && caller.Write);
                RecordAccess reader = services.Rights.Access(TextWorld.Other, column, TextWorld.RecordId);
                Assert.True(reader.Read);
                Assert.False(reader.Write);
                RecordAccess stranger = services.Rights.Access(TextWorld.Stranger, column, TextWorld.RecordId);
                Assert.False(stranger.Read || stranger.Write);

                // Users are active, deactivated or unknown.
                Assert.True(services.Rights.IsActiveUser(TextWorld.Other));
                Assert.False(services.Rights.IsActiveUser(inactive));
                Assert.False(services.Rights.IsActiveUser(new Guid("7e000000-0000-4000-8000-000000000006")));
                return true;
            });

            // The privilege without access to this record: the query as the caller delivers nothing.
            var colleague = new Guid("7e000000-0000-4000-8000-000000000007");
            world.Platform.AddUser(colleague).Privileges.Add(world.Account.ReadPrivilege);
            Assert.Null(world.Platform.AsPlugin(colleague, services => services.Hosts.Find(column, TextWorld.RecordId, colleague)));

            // A table whose rows belong to the organization: everybody with the privilege reads every record.
            world.Account.OrganizationOwned = true;
            Assert.NotNull(world.Platform.AsPlugin(colleague, services => services.Hosts.Find(column, TextWorld.RecordId, colleague)));
            world.Account.OrganizationOwned = false;

            // Without the privilege the query is an error, not an empty answer.
            Assert.Throws<FakeRequestError>(() =>
                world.Platform.AsPlugin(TextWorld.Stranger, services => services.Hosts.Find(column, TextWorld.RecordId, TextWorld.Stranger)));
        }

        [Fact]
        public void a_secured_column_comes_back_empty_for_a_user_without_the_right_to_it()
        {
            var world = new TextWorld();
            HostColumn column = world.Platform.AsPlugin(
                TextWorld.Caller,
                services => services.Metadata.Find(TextWorld.Table, TextWorld.Field, world.Now, true));
            Func<Guid?, string> read = user => world.Platform.AsPlugin(
                TextWorld.Caller,
                services => services.Hosts.Find(column, TextWorld.RecordId, user)).PlainText;
            Assert.Equal(TextWorld.Plain, read(TextWorld.Caller));

            // The row comes, the text does not, and nothing says why. SYSTEM sees everything.
            world.Account.Columns[TextWorld.Field].Secured = true;
            Assert.Equal(string.Empty, read(TextWorld.Caller));
            Assert.Equal(TextWorld.Plain, read(null));

            world.Account.Columns[TextWorld.Field].Readers.Add(TextWorld.Caller);
            Assert.Equal(TextWorld.Plain, read(TextWorld.Caller));
        }

        [Fact]
        public void the_metadata_say_what_the_model_holds()
        {
            var world = new TextWorld();
            world.Account.AddColumn("secret").Secured = true;
            world.Account.AddColumn("rich").RichText = true;
            world.Account.AddColumn("number").Kind = HostColumnKind.Other;
            world.Account.AddColumn("line").Kind = HostColumnKind.SingleLineText;
            world.Platform.AddTable("virtual").Kind = HostTableKind.Virtual;
            world.Platform.Table("virtual").AddColumn("text");
            world.Platform.AddTable("bare").HasAuditColumns = false;
            world.Platform.Table("bare").AddColumn("text");

            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                HostColumn found = services.Metadata.Find(TextWorld.Table, TextWorld.Field, world.Now, true);
                Assert.True(found.Supported);
                Assert.Equal("accountid", found.PrimaryIdColumn);
                Assert.Equal("prvReadaccount", found.ReadPrivilege);
                Assert.Equal("prvWriteaccount", found.WritePrivilege);
                Assert.Equal("prvCreateaccount", found.CreatePrivilege);
                Assert.True(services.Metadata.Find(TextWorld.Table, "line", world.Now, true).Supported);
                Assert.False(services.Metadata.Find(TextWorld.Table, "secret", world.Now, true).Supported);
                Assert.False(services.Metadata.Find(TextWorld.Table, "rich", world.Now, true).Supported);
                Assert.False(services.Metadata.Find(TextWorld.Table, "number", world.Now, true).Supported);
                Assert.False(services.Metadata.Find("virtual", "text", world.Now, true).Supported);
                Assert.False(services.Metadata.Find("bare", "text", world.Now, true).Supported);

                // A table or a column that does not exist is an empty answer, not an error.
                Assert.Null(services.Metadata.Find(TextWorld.Table, "nosuchcolumn", world.Now, true));
                Assert.Null(services.Metadata.Find("nosuchtable", "text", world.Now, true));
                return true;
            });

            world.Platform.RemoveTable(TextWorld.Table);
            Assert.Null(world.Platform.AsPlugin(TextWorld.Caller, services => services.Metadata.Find(TextWorld.Table, TextWorld.Field, world.Now, true)));
        }

        // ---- point 9: rows with an owner, a creator and shares -------------------------------------------

        [Fact]
        public void every_row_has_an_id_an_owner_a_creator_and_shares_and_the_model_gives_the_ids()
        {
            var world = new TextWorld();
            Func<string, RowValues> usage = user => new RowValues()
                .Set(TextColumns.Key, "u|" + user + "|20261222")
                .Set(TextColumns.Name, "u")
                .Set(TextColumns.Kind, RowKinds.Usage)
                .Set(TextColumns.SchemaVersion, TextRules.SchemaVersion);

            // A row the plug-in writes: the model gives the id, SYSTEM owns and created it, nobody shares it.
            Guid id = world.Platform.AsPlugin(TextWorld.Caller, services => services.Rows.Create(usage(TextWorld.Id(TextWorld.Caller))));
            FakeRow row = world.Platform.Row(id);
            Assert.NotEqual(Guid.Empty, id);
            Assert.Equal(FakePlatform.SystemUserId, row.OwnerId);
            Assert.Equal(FakePlatform.SystemUserId, row.CreatedBy);
            Assert.Empty(row.SharedWith);
            Assert.Equal(world.Now, row.CreatedOn);
            Assert.False(world.Platform.CanRead(TextWorld.Caller, id));

            // The code under test does not choose the id of a service row, nor its owner.
            Assert.Throws<InvalidOperationException>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                services.Rows.Create(usage(TextWorld.Id(TextWorld.Other)).Set(TextColumns.PrimaryId, Guid.NewGuid()))));
            Assert.Throws<InvalidOperationException>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                services.Rows.Create(usage(TextWorld.Id(TextWorld.Other)).Set(TextColumns.Owner, new RowRef("systemuser", TextWorld.Caller)))));

            // A row a user creates belongs to him; he can share it, and the share lets the other read.
            Guid request = world.Send(TextWorld.Caller, world.ColumnRequest(RequestKinds.SettingsRead)).Id;
            Assert.Equal(TextWorld.Caller, world.Platform.Row(request).OwnerId);
            Assert.Equal(TextWorld.Caller, world.Platform.Row(request).CreatedBy);
            Assert.False(world.Platform.CanRead(TextWorld.Other, request));
            world.Platform.Share(request, TextWorld.Other);
            Assert.True(world.Platform.CanRead(TextWorld.Other, request));
            world.Platform.Retrieve(TextWorld.Other, request);

            // What a query hands to the plug-in: id, row version, owner, creator and the time of creation.
            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                TextRow found = Assert.Single(services.Rows.Query(new RowQuery { Id = request, Most = 1, Columns = new[] { TextColumns.Kind } }));
                Assert.Equal(request, found.Id);
                Assert.Equal(world.Platform.Row(request).Version, found.Version);
                Assert.Equal(TextWorld.Caller, found.OwnerId);
                Assert.Equal(TextWorld.Caller, found.CreatedBy);
                Assert.Equal(world.Now, found.CreatedOn);
                return true;
            });

            // Every write gives the row a new version; a deleted row keeps neither id nor shares for a new one.
            string version = world.Platform.Row(id).Version;
            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                services.Rows.Update(id, new RowValues().Set(TextColumns.Size, 7), version);
                return true;
            });
            Assert.NotEqual(version, world.Platform.Row(id).Version);
            Guid again = world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                services.Rows.Delete(id, world.Platform.Row(id).Version);
                return services.Rows.Create(usage(TextWorld.Id(TextWorld.Caller)));
            });
            Assert.NotEqual(id, again);
            Assert.Null(world.Platform.Row(id));
        }

        // ---- point 10: searches -----------------------------------------------------------------------------

        [Fact]
        public void a_search_answers_with_filters_order_and_upper_limit()
        {
            var world = new TextWorld(enabled: false);
            string hash = PlainText.Hash("Text");
            Func<string, Guid, DateTime, DateTime?, string, FakeRow> draft = (user, owner, saved, expires, plain) =>
                world.Platform.AddRow(
                    RowKinds.Draft,
                    TextKeys.Draft(TextWorld.Table, TextWorld.RecordId, TextWorld.Field, user),
                    owner,
                    new RowValues()
                        .Set(TextColumns.SourceField, TextWorld.Field)
                        .Set(TextColumns.PlainHash, PlainText.Hash(plain))
                        .Set(TextColumns.SavedOn, saved)
                        .Set(TextColumns.ExpiresOn, expires.HasValue ? (object)expires.Value : null));
            string a = "a0000000-0000-4000-8000-000000000001";
            string b = "a0000000-0000-4000-8000-000000000002";
            string c = "a0000000-0000-4000-8000-000000000003";
            string d = "a0000000-0000-4000-8000-000000000004";
            string e = "a0000000-0000-4000-8000-000000000005";
            string f = "a0000000-0000-4000-8000-000000000006";
            draft(a, FakePlatform.SystemUserId, world.Now.AddMinutes(-30), world.Now.AddDays(1), "Text");
            draft(b, FakePlatform.SystemUserId, world.Now.AddMinutes(-10), world.Now.AddDays(1), "Text");
            draft(c, FakePlatform.SystemUserId, world.Now.AddMinutes(-20), world.Now.AddDays(1), "Text");
            draft(d, FakePlatform.SystemUserId, world.Now.AddMinutes(-5), world.Now, "Text");
            draft(e, TextWorld.Caller, world.Now.AddMinutes(-1), world.Now.AddDays(1), "Text");
            draft(f, FakePlatform.SystemUserId, world.Now.AddMinutes(-2), world.Now.AddDays(1), "anderer Text");
            world.OldRequest(TextWorld.Caller, world.Now.AddMinutes(5));
            world.OldRequest(TextWorld.Caller, world.Now);
            world.OldRequest(TextWorld.Other, world.Now.AddMinutes(5));
            string beginning = "d|" + TextWorld.Table + "|" + TextWorld.RecordId + "|" + TextWorld.Field + "|";
            Func<RowQuery, List<string>> users = query => world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                var found = new List<string>();
                query.Columns = new[] { TextColumns.Key };
                foreach (TextRow row in services.Rows.Query(query))
                {
                    found.Add(row.Values.Text(TextColumns.Key).Substring(beginning.Length).Substring(35));
                }

                return found;
            });

            // "Begins with" alone, in the order of the key.
            Assert.Equal(
                new[] { "1", "2", "3", "4", "5", "6" },
                users(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning), Order = RowOrder.KeyAscending, Most = 50 }));

            // Each filter by itself.
            Assert.Equal(
                new[] { "1", "2", "3", "4", "6" },
                users(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning), GenuineFor = FakePlatform.SystemUserId, Order = RowOrder.KeyAscending, Most = 50 }));
            Assert.Equal(
                new[] { "1", "2", "3", "4", "5" },
                users(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning), PlainHash = hash, Order = RowOrder.KeyAscending, Most = 50 }));
            Assert.Equal(
                new[] { "1", "2", "3", "5", "6" },
                users(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning), ExpiresAfter = world.Now, Order = RowOrder.KeyAscending, Most = 50 }));

            // All of them, the newest first, and no more than asked for.
            var candidates = new RowQuery
            {
                KeyPattern = TextKeys.BeginsWithPattern(beginning),
                GenuineFor = FakePlatform.SystemUserId,
                PlainHash = hash,
                ExpiresAfter = world.Now,
                Order = RowOrder.SavedOnDescending,
                Most = 50,
            };
            Assert.Equal(new[] { "2", "3", "1" }, users(candidates));
            candidates.Most = 2;
            Assert.Equal(new[] { "2", "3" }, users(candidates));

            // Behind a cursor.
            Assert.Equal(
                new[] { "4", "5", "6" },
                users(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning), KeyAfter = beginning + c, Order = RowOrder.KeyAscending, Most = 50 }));

            // By the owner, with the kind and the expiry.
            int open = world.Platform.AsPlugin(TextWorld.Caller, services => services.Rows.Query(new RowQuery
            {
                OwnerId = TextWorld.Caller,
                Kind = RowKinds.Request,
                ExpiresAfter = world.Now,
                Most = 50,
                Columns = new string[0],
            }).Count);
            Assert.Equal(1, open);

            // By the whole key, without regard to case, as the index of the key compares.
            Assert.Single(world.Platform.AsPlugin(TextWorld.Caller, services =>
                services.Rows.Query(new RowQuery { Key = (beginning + a).ToUpperInvariant(), Most = 1 })));

            // A query without an upper limit is a mistake of the code, not an answer.
            Assert.Throws<InvalidOperationException>(() => world.Platform.AsPlugin(TextWorld.Caller, services =>
                services.Rows.Query(new RowQuery { KeyPattern = TextKeys.BeginsWithPattern(beginning) })));
        }

        [Fact]
        public void a_search_reads_an_underscore_as_a_wildcard_and_delivers_only_the_columns_asked_for()
        {
            var world = new TextWorld(enabled: false);
            foreach (string table in new[] { "new_note", "newxnote", "new_notes" })
            {
                world.Platform.AddRow(
                    RowKinds.Settings,
                    TextKeys.Settings(table, "body"),
                    FakePlatform.SystemUserId,
                    new RowValues().Set(TextColumns.Data, "{\"enabled\":true}").Set(TextColumns.Version, 4));
            }

            Func<string, int> hits = pattern => world.Platform.AsPlugin(TextWorld.Caller, services =>
                services.Rows.Query(new RowQuery { KeyPattern = pattern, Most = 50 }).Count);

            // Unmasked, the underscore stands for any one character: the model shows the mistake.
            Assert.Equal(2, hits("s|new_note|%"));
            Assert.Equal(1, hits(TextKeys.BeginsWithPattern("s|new_note|")));
            Assert.Equal("s|new[_]note|%", TextKeys.BeginsWithPattern("s|new_note|"));
            Assert.Equal(3, hits("s|new%"));

            // Only what was asked for comes back; a column that is empty is not there.
            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                TextRow row = Assert.Single(services.Rows.Query(new RowQuery
                {
                    Key = "s|new_note|body",
                    Most = 1,
                    Columns = new[] { TextColumns.Version, TextColumns.Markdown },
                }));
                Assert.Equal(4, row.Values.Number(TextColumns.Version));
                Assert.False(row.Values.Contains(TextColumns.Data));
                Assert.False(row.Values.Contains(TextColumns.Markdown));
                Assert.False(row.Values.Contains(TextColumns.Key));

                TextRow bare = Assert.Single(services.Rows.Query(new RowQuery { Key = "s|new_note|body", Most = 1 }));
                Assert.Equal(0, bare.Values.Count);
                return true;
            });
        }

        // ---- point 14: the steps run for the plug-in's own writes too -------------------------------------------

        [Fact]
        public void a_write_of_the_plug_in_runs_the_steps_again_and_a_refusal_there_fails_the_call()
        {
            var world = new TextWorld();
            FakeRow settings = world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field));

            // With the marker above it, a write as SYSTEM passes the steps, and they are run.
            int lines = world.Platform.Trace.Count;
            world.Platform.AsPlugin(TextWorld.Caller, services =>
            {
                services.Rows.UpdateLocking(settings.Id, new RowValues().Set(TextColumns.Version, 2));
                return true;
            });
            Assert.Equal(2, world.Platform.Row(settings.Id).Values.Number(TextColumns.Version));
            Assert.Equal(lines + 1, world.Platform.Trace.Count);
            Assert.StartsWith("ayonto_text step=writeProtection", world.Platform.Trace[lines]);

            // A user who changes or deletes a row: the two guards answer.
            Assert.Equal(
                TextErrors.ProtocolWrite,
                Assert.Throws<FakeRequestError>(() => world.Platform.Update(
                    TextWorld.Admin, settings.Id, new RowValues().Set(TextColumns.Version, 9))).PluginCode);
            Assert.Equal(
                TextErrors.ProtocolDelete,
                Assert.Throws<FakeRequestError>(() => world.Platform.Delete(TextWorld.Admin, settings.Id)).PluginCode);
            Assert.Equal(2, world.Platform.Row(settings.Id).Values.Number(TextColumns.Version));

            // A write of SYSTEM without the marker is not the plug-in's: the step refuses it.
            Assert.Equal(
                TextErrors.ProtocolWrite,
                Assert.Throws<FakeRequestError>(() => world.Platform.Update(
                    FakePlatform.SystemUserId, settings.Id, new RowValues().Set(TextColumns.Version, 9))).PluginCode);
        }
    }
}
