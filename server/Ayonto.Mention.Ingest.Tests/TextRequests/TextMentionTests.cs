using System;
using System.Collections.Generic;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// Mentions as the request plug-in keeps them (contract §6.8.6, §8.2, §10): who can be
    /// registered, what is written, where each limit lies, what two requests at once leave
    /// behind, and which adoption closes an episode. What is sent is not decided here.
    /// </summary>
    public sealed class TextMentionTests
    {
        private static readonly string[] Channels =
        {
            TextColumns.InAppStatus, TextColumns.EmailStatus, TextColumns.TeamsStatus, TextColumns.ShareStatus,
        };

        private static TextWorld World(string more = "")
        {
            var world = new TextWorld();
            world.EnableMentions(more);
            return world;
        }

        private static TextAnswer Register(TextWorld world, Guid? recipient = null)
        {
            return world.Send(TextWorld.Caller, world.Register(recipient ?? TextWorld.Other));
        }

        private static void AssertOutcome(TextAnswer answer, string outcome, int episode, Guid? recipient = null)
        {
            answer.AssertDone();
            Assert.Equal(outcome, answer.Result["outcome"].AsString());
            Assert.Equal(episode, answer.Result["episode"].AsInt());
            Assert.Equal(
                MentionEventId.Create(
                    TextWorld.Table, TextWorld.RecordId, TextWorld.Field, TextWorld.Id(recipient ?? TextWorld.Other), episode),
                answer.Result["eventId"].AsString());
        }

        private static List<FakeRow> Mentions(TextWorld world)
        {
            var rows = new List<FakeRow>();
            foreach (FakeRow row in world.Platform.Rows)
            {
                if (row.Kind == RowKinds.Mention)
                {
                    rows.Add(row);
                }
            }

            return rows;
        }

        private static bool IsOpen(FakeRow mention)
        {
            return mention.Values.Flag(TextColumns.EpisodeOpen).Value;
        }

        private static string Counted(int hour, int count)
        {
            return "{\"mentions\":{\"hour\":" + hour + ",\"count\":" + count + "}}";
        }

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

        // ---- the id of a mention ------------------------------------------------------------

        [Fact]
        public void the_id_of_a_mention_is_the_one_the_contract_computes()
        {
            TestJson eventId = TestData.Contract["eventId"];
            Assert.Equal("uuid5", eventId["algorithm"].AsString());
            Assert.Equal(MentionEventId.Namespace, eventId["namespace"].AsString());
            Assert.Equal(3, eventId["vectors"].Items.Count);
            foreach (TestJson vector in eventId["vectors"].Items)
            {
                Assert.Equal(
                    vector["eventId"].AsString(),
                    MentionEventId.Create(
                        vector["table"].AsString(),
                        vector["recordId"].AsString(),
                        vector["field"].AsString(),
                        vector["recipientUserId"].AsString(),
                        vector["episode"].AsInt()));
            }
        }

        // ---- what a registration writes -----------------------------------------------------

        [Fact]
        public void a_registration_writes_the_whole_row_first_and_asks_for_the_delivery_after_it()
        {
            TextWorld world = World();
            TextAnswer answer = Register(world);
            AssertOutcome(answer, "created", 1);

            FakeRow mention = Assert.Single(Mentions(world));
            Assert.Equal(
                "m|account|" + TextWorld.RecordId + "|description|" + TextWorld.Id(TextWorld.Other) + "|1",
                mention.Key);
            Assert.Equal(FakePlatform.SystemUserId, mention.OwnerId);
            Assert.Equal(TextWorld.Table, mention.Values.Text(TextColumns.RecordTable));
            Assert.Equal(TextWorld.RecordId, mention.Values.Text(TextColumns.RecordId));
            Assert.Equal(TextWorld.Field, mention.Values.Text(TextColumns.SourceField));
            Assert.Equal(TextWorld.Id(TextWorld.Caller), mention.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(TextWorld.Id(TextWorld.Other), mention.Values.Text(TextColumns.RecipientUserId));
            Assert.Equal(answer.Result["eventId"].AsString(), mention.Values.Text(TextColumns.EventId));
            Assert.Equal(1, mention.Values.Number(TextColumns.Episode));
            Assert.True(IsOpen(mention));
            Assert.Equal("{\"texts\":{},\"delivery\":{}}", mention.Values.Text(TextColumns.Data));
            Assert.Equal(world.Now, mention.Values.Time(TextColumns.DeliveryRequestedOn));
            Assert.False(mention.Values.Has(TextColumns.ExpiresOn), "an open mention expires");

            // One event of the delivery, for a row that was complete before it.
            Assert.Equal(new[] { mention.Id }, world.Platform.DeliveriesRequested);
            var writes = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.EndsWith(mention.Key, StringComparison.Ordinal) || call.Contains(mention.Key + " without"))
                {
                    writes.Add(call);
                }
            }

            Assert.Equal(
                new[] { "rows.create mention " + mention.Key, "rows.update mention " + mention.Key + " without version" },
                writes);

            // And one mention of this hour in the caller's usage row; its bytes are none.
            FakeRow usage = world.UsageRow(TextWorld.Caller);
            Assert.Equal(Counted(19, 1), usage.Values.Text(TextColumns.Data));
            Assert.Equal(0, usage.Values.Number(TextColumns.Size));
        }

        [Fact]
        public void the_request_for_the_delivery_comes_when_every_other_column_is_there()
        {
            TextWorld world = World();
            var columns = new List<string>();
            world.Platform.BeforeCall = call =>
            {
                if (call.StartsWith("rows.update mention", StringComparison.Ordinal))
                {
                    columns.AddRange(world.Platform.PendingRow(RowKinds.Mention).Values.Names);
                }
            };
            Register(world).AssertDone();
            world.Platform.BeforeCall = null;
            columns.Add(TextColumns.DeliveryRequestedOn);
            Assert.Equal(new HashSet<string>(Assert.Single(Mentions(world)).Values.Names), new HashSet<string>(columns));
            Assert.Equal(columns.Count, new HashSet<string>(columns).Count);

            // Also when no channel is switched on: the step then has nothing to do, and that is its answer.
            TextWorld silent = World(",\"inApp\":{\"enabled\":false}");
            Register(silent).AssertDone();
            FakeRow mention = Assert.Single(Mentions(silent));
            Assert.Equal(silent.Now, mention.Values.Time(TextColumns.DeliveryRequestedOn));
            Assert.Equal(new[] { mention.Id }, silent.Platform.DeliveriesRequested);
        }

        [Theory]
        [InlineData("", true, "Pending,Notrequested,Notrequested,None")]
        [InlineData(",\"inApp\":{\"enabled\":false}", true, "Notrequested,Notrequested,Notrequested,None")]
        [InlineData(",\"email\":{\"enabled\":true}", true, "Pending,Pending,Notrequested,None")]
        [InlineData(",\"teams\":{\"enabled\":true}", true, "Pending,Notrequested,Pending,None")]
        [InlineData(",\"share\":{\"enabled\":true}", true, "Pending,Notrequested,Notrequested,Pending")]
        [InlineData(",\"share\":{\"enabled\":true}", false, "Pending,Notrequested,Notrequested,Denied")]
        public void the_settings_decide_the_channels_and_the_callers_right_decides_the_share(string settings, bool mayShare, string expected)
        {
            TextWorld world = World(settings);
            if (mayShare)
            {
                world.Record.Sharers.Add(TextWorld.Caller);
            }

            Register(world).AssertDone();
            FakeRow mention = Assert.Single(Mentions(world));
            string[] names = expected.Split(',');
            for (int index = 0; index < Channels.Length; index++)
            {
                int status = names[index] == "Pending" ? (index == 3 ? ShareStatuses.Pending : ChannelStatuses.Pending)
                    : names[index] == "Notrequested" ? ChannelStatuses.Notrequested
                    : names[index] == "Denied" ? ShareStatuses.Denied
                    : ShareStatuses.None;
                Assert.Equal(status, mention.Values.Number(Channels[index]));
            }

            // The right to share is part of the answer the check of the write access got.
            int asked = 0;
            foreach (string call in world.Platform.AllCalls)
            {
                asked += call == "rights.access account" ? 1 : 0;
            }

            Assert.Equal(1, asked);
        }

        [Fact]
        public void on_a_table_of_the_organization_nobody_can_share_and_the_mention_is_registered_all_the_same()
        {
            TextWorld world = World(",\"share\":{\"enabled\":true}");
            world.Record.Sharers.Add(TextWorld.Caller);
            world.Account.OrganizationOwned = true;
            AssertOutcome(Register(world), "created", 1);
            Assert.Equal(ShareStatuses.Denied, Assert.Single(Mentions(world)).Values.Number(TextColumns.ShareStatus));
            Assert.DoesNotContain("rights.access account", world.Platform.AllCalls);
        }

        // ---- who can be registered ------------------------------------------------------------

        [Theory]
        [InlineData("nobody")]
        [InlineData("disabled")]
        [InlineData("disabled not delivered")]
        [InlineData("application")]
        [InlineData("support")]
        [InlineData("non-interactive")]
        [InlineData("access mode not delivered")]
        [InlineData("hidden from the caller")]
        [InlineData("caller reads no users")]
        [InlineData("caller")]
        public void who_is_not_an_active_person_the_caller_can_see_is_not_registered(string who)
        {
            TextWorld world = World();
            FakeUser other = world.Platform.User(TextWorld.Other);
            Guid recipient = TextWorld.Other;
            switch (who)
            {
                case "nobody":
                    recipient = TextWorld.Person(1);
                    break;
                case "disabled":
                    other.Active = false;
                    break;
                case "disabled not delivered":
                    other.HidesDisabled = true;
                    break;
                case "application":
                    other.IsApplication = true;
                    break;
                case "support":
                    other.AccessMode = FakeUser.SupportAccess;
                    break;
                case "non-interactive":
                    other.AccessMode = FakeUser.NonInteractiveAccess;
                    break;
                case "access mode not delivered":
                    other.AccessMode = null;
                    break;
                case "hidden from the caller":
                    other.HiddenFrom.Add(TextWorld.Caller);
                    break;
                case "caller reads no users":
                    world.Platform.User(TextWorld.Caller).Privileges.Remove(FakeUser.ReadPrivilege);
                    break;
                case "caller":
                    recipient = TextWorld.Caller;
                    break;
                default:
                    throw new InvalidOperationException(who);
            }

            string before = world.ServiceRows();
            Register(world, recipient).AssertRejected(TextErrors.RecipientInvalid);
            Assert.Equal(before, world.ServiceRows());
            Assert.Empty(world.Platform.DeliveriesRequested);
        }

        [Fact]
        public void a_person_with_another_access_mode_is_a_person()
        {
            // Read-write, administrative and read-only access: people, as in the search of the control.
            foreach (int mode in new[] { 0, 1, 2 })
            {
                TextWorld world = World();
                world.Platform.User(TextWorld.Other).AccessMode = mode;
                AssertOutcome(Register(world), "created", 1);
            }
        }

        [Fact]
        public void whether_the_recipient_reads_the_record_is_not_a_question_of_the_registration()
        {
            // §10.3: the delivery looks at it, for each channel. Here nobody is told.
            TextWorld world = World();
            Assert.DoesNotContain(TextWorld.Other, world.Record.Readers);
            AssertOutcome(Register(world), "created", 1);
        }

        // ---- an open episode ------------------------------------------------------------------

        [Fact]
        public void who_has_an_open_episode_is_a_duplicate_before_every_limit_and_nothing_is_written()
        {
            // Every limit is reached: the cool-down runs, the field is full, the hour is used up.
            TextWorld world = World(",\"maxRecipientsPerField\":1,\"maxPerInitiatorPerHour\":1");
            world.Mention(TextWorld.Other, episode: 1, open: false);
            world.Mention(TextWorld.Other, episode: 2, requestedOn: world.Now.AddMinutes(-1));
            world.Usage(TextWorld.Caller, 7).Values[TextColumns.Data] = Counted(19, 1);
            string before = world.ServiceRows();

            AssertOutcome(Register(world), "duplicate", 2);
            Assert.Equal(before, world.ServiceRows());
            Assert.Empty(world.Platform.DeliveriesRequested);
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.DoesNotContain("withinCooldown", call);
                Assert.DoesNotContain("u|", call);
            }
        }

        [Fact]
        public void the_next_episode_follows_the_highest_number_and_not_the_last_in_the_alphabet()
        {
            TextWorld world = World();
            foreach (int episode in new[] { 1, 2, 9, 10 })
            {
                world.Mention(TextWorld.Other, episode, open: false);
            }

            AssertOutcome(Register(world), "created", 11);
            Assert.Equal(5, Mentions(world).Count);
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 11)));
        }

        // ---- the limits -------------------------------------------------------------------------

        [Theory]
        [InlineData(60, 60 * 60, true)]
        [InlineData(60, (60 * 60) - 1, false)]
        [InlineData(1, 60, true)]
        [InlineData(1, 59, false)]
        public void the_cool_down_ends_to_the_second(int minutes, int secondsAgo, bool done)
        {
            TextWorld world = World(",\"cooldownMinutes\":" + minutes);
            world.Mention(TextWorld.Other, open: false, requestedOn: world.Now.AddSeconds(-secondsAgo));
            TextAnswer answer = Register(world);
            if (done)
            {
                AssertOutcome(answer, "created", 2);
            }
            else
            {
                answer.AssertRejected(TextErrors.LimitCooldown);
            }
        }

        [Fact]
        public void the_cool_down_holds_for_the_person_on_the_record_and_for_nobody_else()
        {
            // In another column of the same record, open or closed: it holds.
            foreach (bool open in new[] { false, true })
            {
                TextWorld elsewhere = World();
                elsewhere.Mention(TextWorld.Other, open: open, requestedOn: elsewhere.Now.AddMinutes(-5), field: "ayonto_notes");
                Register(elsewhere).AssertRejected(TextErrors.LimitCooldown);
            }

            // On another record, or for another person: it does not.
            TextWorld world = World();
            world.Mention(TextWorld.Other, open: false, requestedOn: world.Now.AddMinutes(-5), recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            world.Mention(TextWorld.Stranger, open: false, requestedOn: world.Now.AddMinutes(-5));
            AssertOutcome(Register(world), "created", 1);
        }

        [Fact]
        public void a_cool_down_of_zero_is_none_and_is_not_looked_for()
        {
            TextWorld world = World(",\"cooldownMinutes\":0");
            world.Mention(TextWorld.Other, open: false, requestedOn: world.Now);
            AssertOutcome(Register(world), "created", 2);
            foreach (string call in world.Platform.AllCalls)
            {
                Assert.DoesNotContain("withinCooldown", call);
            }
        }

        [Fact]
        public void the_people_with_an_open_episode_in_the_field_are_counted_and_no_others()
        {
            TextWorld world = World();
            world.OpenMentions(19);
            world.Mention(TextWorld.Person(100), open: false);
            world.Mention(TextWorld.Person(101), field: "ayonto_notes");
            world.Mention(TextWorld.Person(102), recordId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
            world.Mention(TextWorld.Person(103), owner: TextWorld.Caller);

            // The twentieth has room, the one after it has not.
            AssertOutcome(Register(world), "created", 1);
            string before = world.ServiceRows();
            Register(world, TextWorld.Stranger).AssertRejected(TextErrors.LimitRecipientsField);
            Assert.Equal(before, world.ServiceRows());
        }

        [Fact]
        public void the_highest_number_of_people_a_field_can_have_is_reached_and_not_passed()
        {
            // As many as the search delivers at most: 200 of them are the limit, not a cut.
            TextWorld world = World(",\"maxRecipientsPerField\":200");
            world.OpenMentions(199);
            AssertOutcome(Register(world), "created", 1);
            Register(world, TextWorld.Stranger).AssertRejected(TextErrors.LimitRecipientsField);
        }

        [Theory]
        [InlineData(null, true, 1)]
        [InlineData("{\"mentions\":{\"hour\":19,\"count\":29}}", true, 30)]
        [InlineData("{\"mentions\":{\"hour\":19,\"count\":30}}", false, 30)]
        [InlineData("{\"mentions\":{\"hour\":19,\"count\":31}}", false, 31)]
        [InlineData("{\"mentions\":{\"hour\":18,\"count\":30}}", true, 1)]
        [InlineData("{\"mentions\":{\"hour\":19,\"count\":-5}}", true, 1)]
        [InlineData("{\"mentions\":{\"hour\":19}}", true, 1)]
        [InlineData("{\"mentions\":{\"count\":30}}", true, 1)]
        [InlineData("{\"mentions\":{\"hour\":\"19\",\"count\":\"30\"}}", true, 1)]
        [InlineData("{\"mentions\":[19,30]}", true, 1)]
        [InlineData("[]", true, 1)]
        [InlineData("{}", true, 1)]
        [InlineData("not json", true, 1)]
        public void the_mentions_of_the_full_hour_are_counted_in_the_usage_row(string stored, bool done, int count)
        {
            TextWorld world = World();
            FakeRow usage = world.Usage(TextWorld.Caller, 4711);
            usage.Values[TextColumns.Data] = stored;
            string version = usage.Version;
            world.Platform.Advance(TimeSpan.FromSeconds(3));

            TextAnswer answer = Register(world);
            if (done)
            {
                AssertOutcome(answer, "created", 1);
            }
            else
            {
                answer.AssertRejected(TextErrors.LimitInitiatorHour);
                Assert.Empty(Mentions(world));
            }

            // Locked in either case; the bytes of the day are not the business of a mention.
            FakeRow now = world.UsageRow(TextWorld.Caller);
            Assert.Equal(usage.Id, now.Id);
            Assert.NotEqual(version, now.Version);
            Assert.Equal(world.Now, now.Values.Time(TextColumns.SavedOn));
            Assert.Equal(Counted(19, count), now.Values.Text(TextColumns.Data));
            Assert.Equal(4711, now.Values.Number(TextColumns.Size));
        }

        [Fact]
        public void the_hour_and_the_day_begin_anew_and_the_count_with_them()
        {
            TextWorld world = World(",\"maxPerInitiatorPerHour\":1");
            world.Platform.Now = new DateTime(2026, 12, 22, 22, 59, 59, DateTimeKind.Utc);
            Register(world).AssertDone();
            Register(world, TextWorld.Stranger).AssertRejected(TextErrors.LimitInitiatorHour);

            // One second later it is another hour, in the same row.
            world.Platform.Advance(TimeSpan.FromSeconds(1));
            Guid row = world.UsageRow(TextWorld.Caller).Id;
            Register(world, TextWorld.Stranger).AssertDone();
            Assert.Equal(row, world.UsageRow(TextWorld.Caller).Id);
            Assert.Equal(Counted(23, 1), world.UsageRow(TextWorld.Caller).Values.Text(TextColumns.Data));

            // At midnight it is another day, and another row. The one of yesterday stays as it is.
            world.Platform.Now = new DateTime(2026, 12, 23, 0, 0, 0, DateTimeKind.Utc);
            Register(world, TextWorld.Admin).AssertDone();
            FakeRow today = world.UsageRow(TextWorld.Caller);
            Assert.NotEqual(row, today.Id);
            Assert.Equal(Counted(0, 1), today.Values.Text(TextColumns.Data));
            Assert.Equal(Counted(23, 1), world.Platform.Row(row).Values.Text(TextColumns.Data));
            Assert.Equal(
                new DateTime(2026, 12, 23, 0, 0, 0, DateTimeKind.Utc).AddHours(TextLimits.UsageRowTtlHours),
                today.Values.Time(TextColumns.ExpiresOn));
        }

        [Fact]
        public void mentions_and_bytes_share_the_row_and_do_not_disturb_each_other()
        {
            TextWorld world = World();
            Register(world).AssertDone();
            world.Send(TextWorld.Caller, world.SaveDraft("12345", "12345")).AssertDone();
            FakeRow usage = world.UsageRow(TextWorld.Caller);
            Assert.Equal(42, usage.Values.Number(TextColumns.Size));
            Assert.Equal(Counted(19, 1), usage.Values.Text(TextColumns.Data));

            Register(world, TextWorld.Stranger).AssertDone();
            Assert.Equal(42, world.UsageRow(TextWorld.Caller).Values.Number(TextColumns.Size));
            Assert.Equal(Counted(19, 2), world.UsageRow(TextWorld.Caller).Values.Text(TextColumns.Data));
        }

        // ---- two requests at once ---------------------------------------------------------------

        [Theory]
        [InlineData("rows.query by key range m|")]
        [InlineData("rows.create usage")]
        [InlineData("rows.query by key m|")]
        [InlineData("rows.create mention")]
        public void two_registrations_of_one_person_leave_one_row_wherever_they_meet(string at)
        {
            TextWorld world = World();
            world.GrantHost(TextWorld.Admin, true, true, false);
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, at, () =>
                second = world.Send(TextWorld.Admin, world.Register(TextWorld.Other)));

            // The second is through first. The first one either sees it or fails and repeats.
            try
            {
                AssertOutcome(Register(world), "duplicate", 1);
            }
            catch (FakeRequestError error)
            {
                Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
                Assert.Null(world.UsageRow(TextWorld.Caller));
            }

            world.Platform.BeforeCall = null;
            Assert.True(ran());
            AssertOutcome(second, "created", 1);
            AssertOutcome(Register(world), "duplicate", 1);

            FakeRow mention = Assert.Single(Mentions(world));
            Assert.Equal(TextWorld.Id(TextWorld.Admin), mention.Values.Text(TextColumns.ActorUserId));
            Assert.Equal(new[] { mention.Id }, world.Platform.DeliveriesRequested);
        }

        [Theory]
        [InlineData(5, true)]
        [InlineData(2, false)]
        public void two_registrations_of_one_caller_are_queued_and_both_are_counted(int most, bool bothFit)
        {
            // Two columns of one form. The first has found the usage row and is about to lock
            // it; the second gets there before it and takes the last place of the hour.
            TextWorld world = World(",\"maxPerInitiatorPerHour\":" + most);
            Register(world, TextWorld.Admin).AssertDone();
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, "rows.update usage", () => second = Register(world, TextWorld.Stranger));
            TextAnswer first = Register(world);
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            AssertOutcome(second, "created", 1, TextWorld.Stranger);
            if (bothFit)
            {
                AssertOutcome(first, "created", 1);
            }
            else
            {
                first.AssertRejected(TextErrors.LimitInitiatorHour);
                Assert.Null(world.MentionRow(TextWorld.Other));
            }

            Assert.Equal(Counted(19, bothFit ? 3 : 2), world.UsageRow(TextWorld.Caller).Values.Text(TextColumns.Data));
        }

        [Fact]
        public void two_registrations_and_an_adoption_at_once_leave_one_open_row()
        {
            // The first episode is over the moment the adoption is through: the version that
            // is replaced named the person, the new one does not. Then both register them.
            TextWorld world = World(",\"cooldownMinutes\":0");
            world.GrantHost(TextWorld.Admin, true, true, false);
            world.Mention(TextWorld.Other);
            world.FieldState("@Person 0", "Alt", 1).Values[TextColumns.Data] = TextWorld.Directory(TextWorld.Other);
            world.Draft(TextWorld.Admin, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1);

            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, "rows.query by key range m|", () =>
            {
                world.Send(TextWorld.Admin, world.Commit(1)).AssertDone();
                second = world.Send(TextWorld.Admin, world.Register(TextWorld.Other));
            });
            AssertOutcome(Register(world), "duplicate", 2);
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            AssertOutcome(second, "created", 2);
            Assert.Equal(2, Mentions(world).Count);
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other, 1)));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 2)));
        }

        [Fact]
        public void a_mention_that_changes_while_it_is_closed_is_the_expected_conflict()
        {
            // The delivery writes to the row between the search and the write of the adoption.
            TextWorld world = World();
            FakeRow mention = world.Mention(TextWorld.Other, inApp: ChannelStatuses.Pending);
            world.FieldState("@Person 0", "Alt", 1).Values[TextColumns.Data] = TextWorld.Directory(TextWorld.Other);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1);
            Func<bool> ran = Meanwhile(world, "rows.update mention", () =>
                world.Platform.AsPlugin(TextWorld.Stranger, services =>
                {
                    services.Rows.UpdateLocking(mention.Id, new RowValues().Set(TextColumns.InAppStatus, ChannelStatuses.Delivered));
                    return true;
                }));
            FakeRequestError error = world.Refused(TextWorld.Caller, world.Commit(1));
            world.Platform.BeforeCall = null;

            // The whole adoption is rolled back; the repetition keeps what was delivered.
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
            Assert.Equal(1, world.FieldStateRow().Values.Number(TextColumns.Version));
            Assert.NotNull(world.DraftRow(TextWorld.Caller));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other)));

            world.Send(TextWorld.Caller, world.Commit(1)).AssertDone();
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other)));
            Assert.Equal(ChannelStatuses.Delivered, world.MentionRow(TextWorld.Other).Values.Number(TextColumns.InAppStatus));
        }

        // ---- the end of an episode ----------------------------------------------------------------

        /// <summary>
        /// The person is in the replaced version or not, in the new one or not, and the
        /// registration lies this many seconds back.
        /// </summary>
        [Theory]
        [InlineData(true, false, 1, true)]
        [InlineData(true, true, 1, false)]
        [InlineData(true, true, 90000, false)]
        [InlineData(false, true, 90000, false)]
        [InlineData(false, false, 86399, false)]
        [InlineData(false, false, 86400, false)]
        [InlineData(false, false, 86401, true)]
        public void a_version_closes_who_was_removed_and_who_never_came_into_the_text(
            bool inReplaced, bool inNew, int secondsAgo, bool closes)
        {
            // It makes no difference who registered the person, not even to an adoption of their own.
            Assert.Equal(24, TextLimits.UnlistedMentionHours);
            foreach (Guid registeredBy in new[] { TextWorld.Admin, TextWorld.Caller })
            {
                TextWorld world = World();
                world.Mention(TextWorld.Other, requestedOn: world.Now.AddSeconds(-secondsAgo), actor: registeredBy);
                world.FieldState("alt", "Alt", 1).Values[TextColumns.Data] =
                    inReplaced ? TextWorld.Directory(TextWorld.Stranger, TextWorld.Other) : TextWorld.Directory(TextWorld.Stranger);
                world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1).Values[TextColumns.Data] =
                    inNew ? TextWorld.Directory(TextWorld.Other) : TextWorld.Directory();
                string version = world.MentionRow(TextWorld.Other).Version;

                world.Send(TextWorld.Caller, world.Commit(1)).AssertDone();
                Assert.Equal(!closes, IsOpen(world.MentionRow(TextWorld.Other)));
                Assert.Equal(!closes, version == world.MentionRow(TextWorld.Other).Version);
                Assert.Empty(world.Platform.DeliveriesRequested);
            }
        }

        [Fact]
        public void what_is_still_waiting_is_dropped_and_what_has_happened_stays()
        {
            TextWorld world = World();
            foreach (Guid person in new[] { TextWorld.Other, TextWorld.Stranger })
            {
                bool waiting = person == TextWorld.Other;
                FakeRow mention = world.Mention(person);
                mention.Values
                    .Set(TextColumns.InAppStatus, waiting ? ChannelStatuses.Pending : ChannelStatuses.Delivered)
                    .Set(TextColumns.EmailStatus, waiting ? ChannelStatuses.Pending : ChannelStatuses.Sending)
                    .Set(TextColumns.TeamsStatus, waiting ? ChannelStatuses.Pending : ChannelStatuses.Notrequested)
                    .Set(TextColumns.ShareStatus, waiting ? ShareStatuses.Pending : ShareStatuses.Granted)
                    .Set(TextColumns.Data, "{\"texts\":{},\"delivery\":{\"share\":{\"on\":\"2026-12-21T10:00:00Z\"}}}");
            }

            world.FieldState("alt", "Alt", 1).Values[TextColumns.Data] = TextWorld.Directory(TextWorld.Other, TextWorld.Stranger);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1);
            RowValues happened = world.MentionRow(TextWorld.Stranger).Values.Copy();
            RowValues waited = world.MentionRow(TextWorld.Other).Values.Copy();
            world.Send(TextWorld.Caller, world.Commit(1)).AssertDone();

            RowValues dropped = world.MentionRow(TextWorld.Other).Values;
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other)));
            Assert.Equal(ChannelStatuses.Skipped, dropped.Number(TextColumns.InAppStatus));
            Assert.Equal(ChannelStatuses.Skipped, dropped.Number(TextColumns.EmailStatus));
            Assert.Equal(ChannelStatuses.Skipped, dropped.Number(TextColumns.TeamsStatus));
            Assert.Equal(ShareStatuses.None, dropped.Number(TextColumns.ShareStatus));
            Assert.Equal(waited.Text(TextColumns.Data), dropped.Text(TextColumns.Data));
            Assert.Equal(waited.Time(TextColumns.DeliveryRequestedOn), dropped.Time(TextColumns.DeliveryRequestedOn));

            Assert.False(IsOpen(world.MentionRow(TextWorld.Stranger)));
            foreach (string column in happened.Names)
            {
                if (column != TextColumns.EpisodeOpen)
                {
                    Assert.True(Equals(happened[column], world.MentionRow(TextWorld.Stranger).Values[column]), column + " changed");
                }
            }
        }

        [Theory]
        [InlineData("draft.commit")]
        [InlineData("draft.commit, mentions off")]
        [InlineData("draft.commit, first version")]
        [InlineData("draft.bind")]
        [InlineData("draft.save")]
        [InlineData("field.read")]
        [InlineData("field.read, empty text")]
        public void every_way_a_version_comes_about_closes_episodes(string way)
        {
            TextWorld world = World();
            world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-30));
            bool first = way == "draft.commit, first version" || way == "draft.bind";
            if (!first)
            {
                world.FieldState("alt", "Alt", 1).Values[TextColumns.Data] = TextWorld.Directory(TextWorld.Other);
            }

            RowValues request;
            switch (way)
            {
                case "draft.commit, mentions off":
                    world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Values[TextColumns.Data] = "{\"enabled\":true}";
                    goto case "draft.commit";
                case "draft.commit":
                case "draft.commit, first version":
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: first ? (int?)null : 1);
                    request = world.Commit(first ? (int?)null : 1);
                    break;
                case "draft.bind":
                    world.UnboundDraft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
                    request = world.Bind();
                    break;
                case "draft.save":
                    world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1);
                    world.SaveHost(TextWorld.Plain, TextWorld.Caller, world.Now);
                    request = world.SaveDraft("Neuer Text", "Neuer Text", 2);
                    break;
                case "field.read":
                    world.Draft(TextWorld.Other, TextWorld.Markdown, TextWorld.Plain, baseVersion: 1);
                    world.SaveHost(TextWorld.Plain, TextWorld.Other, world.Now);
                    request = world.RecordRequest(RequestKinds.FieldRead);
                    break;
                case "field.read, empty text":
                    world.SaveHost(string.Empty, TextWorld.Other, world.Now);
                    request = world.RecordRequest(RequestKinds.FieldRead);
                    break;
                default:
                    throw new InvalidOperationException(way);
            }

            world.Send(TextWorld.Caller, request).AssertDone();
            Assert.Equal(first ? 1 : 2, world.FieldStateRow().Values.Number(TextColumns.Version));
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other)));
        }

        [Fact]
        public void only_the_open_mentions_of_this_field_are_touched_and_in_the_order_of_their_keys()
        {
            const string Elsewhere = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
            TextWorld world = World();
            DateTime old = world.Now.AddDays(-3);
            var people = new[] { TextWorld.Person(3), TextWorld.Person(1), TextWorld.Person(2) };
            foreach (Guid person in people)
            {
                world.Mention(person, requestedOn: old);
            }

            world.Mention(TextWorld.Person(1), requestedOn: old, field: "ayonto_notes");
            world.Mention(TextWorld.Person(1), requestedOn: old, recordId: Elsewhere);
            FakeRow planted = world.Mention(TextWorld.Person(4), requestedOn: old, owner: TextWorld.Other);
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();

            var closed = new List<string>();
            foreach (string call in world.Platform.AllCalls)
            {
                if (call.StartsWith("rows.update mention ", StringComparison.Ordinal))
                {
                    closed.Add(call);
                }
            }

            var expected = new List<string>();
            foreach (int person in new[] { 1, 2, 3 })
            {
                expected.Add("rows.update mention " + world.MentionRow(TextWorld.Person(person)).Key + " if version");
                Assert.False(IsOpen(world.MentionRow(TextWorld.Person(person))));
            }

            Assert.Equal(expected, closed);
            Assert.True(IsOpen(world.Platform.Row(planted.Id)));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Person(1), field: "ayonto_notes")));
        }

        [Fact]
        public void a_mention_nobody_asked_the_delivery_for_does_not_grow_old()
        {
            // Such a row cannot come about; if there is one, nothing says how old it is.
            TextWorld world = World();
            world.Mention(TextWorld.Other).Values[TextColumns.DeliveryRequestedOn] = null;
            world.Draft(TextWorld.Caller, TextWorld.Markdown, TextWorld.Plain);
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other)));
        }

        [Fact]
        public void a_closed_episode_makes_room_and_the_person_can_be_mentioned_again()
        {
            TextWorld world = World(",\"maxRecipientsPerField\":1,\"cooldownMinutes\":0");
            Register(world).AssertDone();
            Register(world, TextWorld.Stranger).AssertRejected(TextErrors.LimitRecipientsField);

            // The text names the person, then it does not any more.
            world.Send(TextWorld.Caller, world.SaveDraft("@Person 0", TextWorld.Plain).Set(TextColumns.Data, TextWorld.Directory(TextWorld.Other))).AssertDone();
            world.Send(TextWorld.Caller, world.Commit()).AssertDone();
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other)));
            world.Send(TextWorld.Caller, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 1, 1)).AssertDone();
            world.Send(TextWorld.Caller, world.Commit(1)).AssertDone();
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other)));

            AssertOutcome(Register(world), "created", 2);
            Assert.Equal(2, Mentions(world).Count);
        }

        // ---- an open episode that is over -----------------------------------------------------------

        /// <summary>The caller stores a draft that names these people and has it adopted.</summary>
        private static void SaveVersion(TextWorld world, Guid by, int? baseVersion, params Guid[] named)
        {
            world.Send(by, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 1, baseVersion)
                .Set(TextColumns.Data, TextWorld.Directory(named))).AssertDone();
            world.Send(by, world.Commit(baseVersion)).AssertDone();
        }

        /// <summary>
        /// The version that belongs to the field: who wrote it, how long after the
        /// registration, and whom it names.
        /// </summary>
        private static void Version(TextWorld world, FakeRow mention, Guid by, int secondsAfter, params Guid[] named)
        {
            world.FieldState(TextWorld.Markdown, TextWorld.Plain, 4, by).Values
                .Set(TextColumns.SavedOn, mention.Values.Time(TextColumns.DeliveryRequestedOn).Value.AddSeconds(secondsAfter))
                .Set(TextColumns.Data, TextWorld.Directory(named));
        }

        [Fact]
        public void who_was_taken_out_before_the_text_was_saved_is_told_when_somebody_mentions_them_again()
        {
            // Chosen and registered, deleted again, and only then the form is saved: no version
            // ever named the person. Hours later somebody else mentions them.
            TextWorld world = World();
            world.GrantHost(TextWorld.Admin, true, true, false);
            AssertOutcome(Register(world), "created", 1);
            world.Platform.Now = world.Now.AddSeconds(20);
            SaveVersion(world, TextWorld.Caller, null);

            world.Platform.Now = world.Now.AddHours(3);
            AssertOutcome(world.Send(TextWorld.Admin, world.Register(TextWorld.Other)), "created", 2);
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other, 1)));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 2)));
            Assert.Equal(
                new[] { world.MentionRow(TextWorld.Other, 1).Id, world.MentionRow(TextWorld.Other, 2).Id },
                world.Platform.DeliveriesRequested);
        }

        [Fact]
        public void who_is_registered_while_an_older_text_is_being_stored_keeps_the_notification_and_the_episode()
        {
            // The form saved a text without the person. The author chose them right after it and
            // left the field, so the registration was there before the draft of that text was.
            TextWorld world = World(",\"cooldownMinutes\":0,\"email\":{\"enabled\":true},\"share\":{\"enabled\":true}");
            world.Record.Sharers.Add(TextWorld.Caller);
            AssertOutcome(Register(world), "created", 1);
            string registered = world.Platform.Fingerprint(row => row.Kind == RowKinds.Mention);
            world.Platform.Now = world.Now.AddSeconds(2);
            SaveVersion(world, TextWorld.Caller, null);

            // Nothing was sent yet, and all of it still is.
            Assert.Equal(registered, world.Platform.Fingerprint(row => row.Kind == RowKinds.Mention));
            Assert.Equal(ChannelStatuses.Pending, world.MentionRow(TextWorld.Other).Values.Number(TextColumns.InAppStatus));

            // The next version has the person in it: mentioned again, they are not told twice.
            world.Platform.Now = world.Now.AddMinutes(5);
            SaveVersion(world, TextWorld.Caller, 1, TextWorld.Other);
            AssertOutcome(Register(world), "duplicate", 1);
        }

        [Theory]
        [InlineData(60)]
        [InlineData(0)]
        public void who_is_registered_again_before_the_next_version_is_told_twice_at_worst(int cooldownMinutes)
        {
            // What is left of it (contract §10.1): the person stands in the form and in no version
            // yet. A registration whose answer was lost is repeated, for example.
            TextWorld world = World(",\"cooldownMinutes\":" + cooldownMinutes);
            AssertOutcome(Register(world), "created", 1);
            world.Platform.Now = world.Now.AddSeconds(2);
            SaveVersion(world, TextWorld.Caller, null);

            TextAnswer again = Register(world);
            if (cooldownMinutes == 0)
            {
                AssertOutcome(again, "created", 2);
            }
            else
            {
                again.AssertRejected(TextErrors.LimitCooldown);
            }

            Assert.Equal(cooldownMinutes == 0 ? 2 : 1, world.Platform.DeliveriesRequested.Count);
        }

        /// <summary>
        /// The version was written by who registered the person or by somebody else, this many
        /// seconds after the registration, names the person or not, and the registration lies
        /// this many seconds back.
        /// </summary>
        [Theory]
        [InlineData(true, 1, false, 7200, true)]
        [InlineData(true, 0, false, 7200, false)]
        [InlineData(true, -1, false, 7200, false)]
        [InlineData(true, 1, true, 7200, false)]
        [InlineData(false, 1, false, 7200, false)]
        [InlineData(false, 1, false, 86400, false)]
        [InlineData(false, 1, false, 86401, true)]
        [InlineData(false, -1, false, 86401, true)]
        [InlineData(true, -1, false, 86401, true)]
        [InlineData(true, 1, true, 86401, false)]
        [InlineData(false, -1, true, 86401, false)]
        public void a_registration_finds_out_from_the_version_whether_the_open_episode_is_over(
            bool byWhoRegistered, int secondsAfter, bool named, int secondsAgo, bool over)
        {
            TextWorld world = World();
            FakeRow mention = world.Mention(TextWorld.Other, 3, requestedOn: world.Now.AddSeconds(-secondsAgo), actor: TextWorld.Admin);
            Version(
                world,
                mention,
                byWhoRegistered ? TextWorld.Admin : TextWorld.Stranger,
                secondsAfter,
                named ? new[] { TextWorld.Stranger, TextWorld.Other } : new[] { TextWorld.Stranger });
            string before = world.ServiceRows();

            AssertOutcome(Register(world), over ? "created" : "duplicate", over ? 4 : 3);
            Assert.Equal(!over, IsOpen(world.MentionRow(TextWorld.Other, 3)));
            Assert.Equal(!over, before == world.ServiceRows());
        }

        /// <summary>
        /// A field that never had a version names nobody, and nobody can have written one after
        /// the registration: only its age tells. A version somebody else put there is none.
        /// </summary>
        [Theory]
        [InlineData(false, 7200, false)]
        [InlineData(false, 86400, false)]
        [InlineData(false, 86401, true)]
        [InlineData(true, 7200, false)]
        [InlineData(true, 86400, false)]
        [InlineData(true, 86401, true)]
        public void without_a_version_the_open_episode_is_over_after_a_day(bool planted, int secondsAgo, bool over)
        {
            TextWorld world = World();
            world.Mention(TextWorld.Other, requestedOn: world.Now.AddSeconds(-secondsAgo), actor: TextWorld.Admin);
            if (planted)
            {
                world.FieldState(TextWorld.Markdown, TextWorld.Plain, 4, TextWorld.Admin, owner: TextWorld.Stranger).Values
                    .Set(TextColumns.SavedOn, world.Now)
                    .Set(TextColumns.Data, TextWorld.Directory(over ? new[] { TextWorld.Other } : new Guid[0]));
            }

            AssertOutcome(Register(world), over ? "created" : "duplicate", over ? 2 : 1);
            Assert.Equal(!over, IsOpen(world.MentionRow(TextWorld.Other, 1)));
        }

        [Fact]
        public void what_is_still_on_its_way_for_the_episode_that_is_over_stays_on_its_way()
        {
            TextWorld world = World();
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-2), actor: TextWorld.Admin);
            mention.Values
                .Set(TextColumns.InAppStatus, ChannelStatuses.Pending)
                .Set(TextColumns.EmailStatus, ChannelStatuses.Sending)
                .Set(TextColumns.TeamsStatus, ChannelStatuses.Pending)
                .Set(TextColumns.ShareStatus, ShareStatuses.Pending);
            Version(world, mention, TextWorld.Admin, 1);
            RowValues before = mention.Values.Copy();

            AssertOutcome(Register(world), "created", 2);
            RowValues after = world.MentionRow(TextWorld.Other).Values;
            Assert.Equal(false, after.Flag(TextColumns.EpisodeOpen));
            foreach (string column in before.Names)
            {
                Assert.True(column == TextColumns.EpisodeOpen || Equals(before[column], after[column]), column + " changed");
            }
        }

        [Theory]
        [InlineData(",\"cooldownMinutes\":180", 0, TextErrors.LimitCooldown)]
        [InlineData(",\"maxRecipientsPerField\":3", 3, TextErrors.LimitRecipientsField)]
        [InlineData(",\"maxPerInitiatorPerHour\":1", 0, TextErrors.LimitInitiatorHour)]
        public void after_an_episode_that_is_over_every_limit_holds_and_a_refusal_leaves_it_open(string settings, int others, string code)
        {
            TextWorld world = World(settings);
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-2), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, 1);
            world.OpenMentions(others);
            world.Usage(TextWorld.Caller, 7).Values[TextColumns.Data] = Counted(19, 1);

            Register(world).AssertRejected(code);
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other)));
            Assert.Null(world.MentionRow(TextWorld.Other, 2));
            Assert.Equal(Counted(19, 1), world.UsageRow(TextWorld.Caller).Values.Text(TextColumns.Data));
        }

        [Fact]
        public void the_episode_that_is_over_takes_no_place_in_the_field()
        {
            TextWorld world = World(",\"maxRecipientsPerField\":3");
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-2), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, 1);
            world.OpenMentions(2);
            AssertOutcome(Register(world), "created", 2);
        }

        [Fact]
        public void the_tenth_episode_is_written_in_the_order_of_the_keys_too()
        {
            // By key it comes before the ninth. The platform of the tests insists on the order.
            TextWorld world = World();
            FakeRow mention = world.Mention(TextWorld.Other, 9, requestedOn: world.Now.AddHours(-2), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, 1);
            AssertOutcome(Register(world), "created", 10);
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other, 9)));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 10)));
        }

        [Fact]
        public void a_mention_that_changes_while_a_registration_ends_it_is_the_expected_conflict()
        {
            // Its delivery is late and writes between the search and the write.
            TextWorld world = World();
            FakeRow mention = world.Mention(
                TextWorld.Other, requestedOn: world.Now.AddHours(-2), inApp: ChannelStatuses.Pending, actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, 1);
            Func<bool> ran = Meanwhile(world, "rows.update mention", () =>
                world.Platform.AsPlugin(TextWorld.Stranger, services =>
                {
                    services.Rows.UpdateLocking(mention.Id, new RowValues().Set(TextColumns.InAppStatus, ChannelStatuses.Delivered));
                    return true;
                }));
            FakeRequestError error = world.Refused(TextWorld.Caller, world.Register(TextWorld.Other));
            world.Platform.BeforeCall = null;

            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
            Assert.True(IsOpen(Assert.Single(Mentions(world))));

            AssertOutcome(Register(world), "created", 2);
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other)));
            Assert.Equal(ChannelStatuses.Delivered, world.MentionRow(TextWorld.Other).Values.Number(TextColumns.InAppStatus));
        }

        /// <summary>
        /// The second is through before the first one writes to the episode that is over. Once
        /// it has, every other registration of the person waits for it.
        /// </summary>
        [Theory]
        [InlineData("rows.query by key f|", 1)]
        [InlineData("rows.create usage", 1)]
        [InlineData("rows.update mention", 1)]
        [InlineData("rows.query by key f|", 9)]
        [InlineData("rows.create usage", 9)]
        public void two_registrations_after_an_episode_that_is_over_leave_one_open_row(string at, int episode)
        {
            TextWorld world = World(",\"cooldownMinutes\":0");
            world.GrantHost(TextWorld.Stranger, true, true, false);
            FakeRow mention = world.Mention(TextWorld.Other, episode, requestedOn: world.Now.AddHours(-2), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, 1);
            TextAnswer second = null;
            Func<bool> ran = Meanwhile(world, at, () =>
                second = world.Send(TextWorld.Stranger, world.Register(TextWorld.Other)));

            FakeRequestError error = world.Refused(TextWorld.Caller, world.Register(TextWorld.Other));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
            Assert.Null(world.UsageRow(TextWorld.Caller));
            AssertOutcome(second, "created", episode + 1);
            AssertOutcome(Register(world), "duplicate", episode + 1);
            Assert.Equal(2, Mentions(world).Count);
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other, episode)));
        }

        [Fact]
        public void an_adoption_that_closes_the_episode_a_registration_ends_is_the_expected_conflict()
        {
            // The episode is over for both of them: it is older than a day.
            TextWorld world = World();
            world.GrantHost(TextWorld.Admin, true, true, false);
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-25), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, -1);
            Func<bool> ran = Meanwhile(world, "rows.update mention", () => SaveVersion(world, TextWorld.Admin, 4));

            FakeRequestError error = world.Refused(TextWorld.Caller, world.Register(TextWorld.Other));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
            Assert.False(IsOpen(Assert.Single(Mentions(world))));

            AssertOutcome(Register(world), "created", 2);
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 2)));
        }

        [Fact]
        public void a_registration_that_ends_the_episode_an_adoption_closes_is_the_expected_conflict()
        {
            TextWorld world = World();
            world.GrantHost(TextWorld.Admin, true, true, false);
            FakeRow mention = world.Mention(TextWorld.Other, requestedOn: world.Now.AddHours(-25), actor: TextWorld.Admin);
            Version(world, mention, TextWorld.Admin, -1);
            world.Send(TextWorld.Admin, world.SaveDraft(TextWorld.Markdown, TextWorld.Plain, 1, 4)).AssertDone();
            TextAnswer registered = null;
            Func<bool> ran = Meanwhile(world, "rows.update mention", () => registered = Register(world));

            FakeRequestError error = world.Refused(TextWorld.Admin, world.Commit(4));
            world.Platform.BeforeCall = null;
            Assert.True(ran());
            Assert.Equal(TextErrors.ConcurrentUpdate, error.PluginCode);
            AssertOutcome(registered, "created", 2);

            // The adoption that follows leaves the new episode alone: it is a moment old.
            world.Send(TextWorld.Admin, world.Commit(4)).AssertDone();
            Assert.False(IsOpen(world.MentionRow(TextWorld.Other, 1)));
            Assert.True(IsOpen(world.MentionRow(TextWorld.Other, 2)));
            Assert.Equal(ChannelStatuses.Pending, world.MentionRow(TextWorld.Other, 2).Values.Number(TextColumns.InAppStatus));
        }
    }
}
