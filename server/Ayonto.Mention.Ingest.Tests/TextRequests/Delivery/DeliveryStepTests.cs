using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>What the step `delivery` holds beyond the cases of the shared file (contract §10.2, §10.3).</summary>
    public sealed class DeliveryStepTests
    {
        private static readonly string AskActor = FakeDelivery.AskPerson + " " + DeliveryWorld.Actor.ToString("D");

        [Fact]
        public void the_usual_run_shares_notifies_and_hands_over()
        {
            DeliveryWorld world = DeliveryWorld.Usual();
            StepReport report = world.Platform.Deliver(world.MentionId);

            Assert.Equal(new[] { "grantRead", "notify", "createTeamsMessage" }, world.Delivery.Deeds);
            Assert.Equal(new[] { "granted", "delivered", "notrequested", "delivered" }, DeliverySpecs.Order.Select(world.StatusOf));
            Assert.Equal(new[] { "share", "inApp", "teams" }, report.Channels.Select(channel => channel.Channel));
            Assert.All(report.Channels, channel => Assert.Null(channel.Code));
        }

        [Fact]
        public void a_mention_whose_episode_is_over_by_now_is_delivered_all_the_same()
        {
            // A registration can end the episode before the delivery got to it (contract §10.1).
            DeliveryWorld world = DeliveryWorld.Usual();
            world.Platform.Row(world.MentionId).Values[TextColumns.EpisodeOpen] = false;
            world.Platform.Deliver(world.MentionId);

            Assert.Equal(new[] { "grantRead", "notify", "createTeamsMessage" }, world.Delivery.Deeds);
            Assert.Equal(false, world.Row[TextColumns.EpisodeOpen]);
        }

        [Fact]
        public void a_second_run_of_the_same_mention_does_nothing()
        {
            DeliveryWorld world = DeliveryWorld.Usual();
            world.Platform.Deliver(world.MentionId);
            List<string> first = world.Done();
            int calls = world.Platform.AllCalls.Count;

            world.Platform.Deliver(world.MentionId);
            Assert.Equal(first, world.Done());

            // It reads its row, and that is all.
            Assert.Equal(calls + 1, world.Platform.AllCalls.Count);
        }

        [Fact]
        public void a_run_that_finds_an_e_mail_on_its_way_sends_nothing_and_asks_only_for_the_activity()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
            world.Platform.FailWhen = call => call.StartsWith(FakeDelivery.SendMail, StringComparison.Ordinal);
            world.Delivery.Unanswered = call => call.StartsWith(FakeDelivery.CreateMail, StringComparison.Ordinal);
            world.Platform.Deliver(world.MentionId);
            Assert.Equal("sending", world.StatusOf(DeliverySpecs.Email));

            // The activity came to be all the same, and somebody else has sent it since.
            world.Delivery.Activities[world.MentionId] = 6;
            world.Platform.FailWhen = null;
            world.Delivery.Unanswered = null;
            int deeds = world.Delivery.Deeds.Count;
            List<string> first = world.Done();
            world.Platform.Deliver(world.MentionId);
            Assert.Equal(2, world.Platform.LastCalls.Count);
            Assert.Equal(FakeDelivery.AskActivity, world.Platform.LastCalls[1]);
            Assert.Equal(deeds, world.Delivery.Deeds.Count);
            Assert.Equal(first, world.Done());

            // It is sent. Neither the settings nor the record matter for the end of it.
            world.Delivery.Activities[world.MentionId] = 3;
            world.Delivery.RemoveRecord(TextWorld.Table, TextWorld.RecordId);
            world.Platform.RemoveRow(world.Platform.RowByKey(TextKeys.Settings(TextWorld.Table, TextWorld.Field)).Id);
            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal("delivered", world.StatusOf(DeliverySpecs.Email));
            Assert.Empty(world.Delivery.Activities);
            Assert.Equal(new[] { "email" }, report.Channels.Select(channel => channel.Channel));
        }

        public enum Meanwhile
        {
            Nothing,
            TheEpisodeCloses,
            TheOtherRunWrites,
            TheEpisodeClosesAndAgain,
            TheRowGoes,
        }

        /// <summary>
        /// The run that hands an e-mail over can still be at work when another one confirms
        /// it. The one that confirms writes only what is still true, and tries it twice.
        /// </summary>
        [Theory]
        [InlineData(Meanwhile.Nothing, "delivered", "failed", 1)]
        [InlineData(Meanwhile.TheEpisodeCloses, "delivered", "skipped", 2)]
        [InlineData(Meanwhile.TheOtherRunWrites, "failed", "delivered", 1)]
        [InlineData(Meanwhile.TheEpisodeClosesAndAgain, "sending", "skipped", 2)]
        [InlineData(Meanwhile.TheRowGoes, null, null, 1)]
        public void a_run_that_confirms_writes_only_what_is_still_true(Meanwhile what, string email, string teams, int writes)
        {
            DeliveryWorld world = OnItsWay("teams");
            world.Delivery.Activities[world.MentionId] = 3;
            world.Platform.Advance(TimeSpan.FromHours(25));
            int seen = 0;
            world.Platform.BeforeCall = call =>
            {
                if (!call.StartsWith("rows.update mention", StringComparison.Ordinal))
                {
                    return;
                }

                Assert.EndsWith("if version", call);
                seen++;
                FakeRow row = world.Platform.Row(world.MentionId);
                if (what == Meanwhile.TheRowGoes)
                {
                    world.Platform.RemoveRow(row.Id);
                }
                else if (what == Meanwhile.TheOtherRunWrites && seen == 1)
                {
                    row.Values[TextColumns.EmailStatus] = ChannelStatuses.Failed;
                    row.Values[TextColumns.TeamsStatus] = ChannelStatuses.Delivered;
                    row.Values[TextColumns.Data] = "{\"texts\":{\"teams\":{\"title\":\"of the other\"}},\"delivery\":{}}";
                    DeliveryWorld.Written(row);
                }
                else if (what == Meanwhile.TheEpisodeClosesAndAgain || (what == Meanwhile.TheEpisodeCloses && seen == 1))
                {
                    row.Values[TextColumns.EpisodeOpen] = false;
                    row.Values[TextColumns.TeamsStatus] = ChannelStatuses.Skipped;
                    DeliveryWorld.Written(row);
                }
            };

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Null(report.Code);
            Assert.Equal(writes, seen);
            if (email == null)
            {
                Assert.Null(world.Platform.Row(world.MentionId));
                Assert.Empty(report.Channels);
                return;
            }

            RowValues after = world.Platform.Row(world.MentionId).Values;
            Assert.Equal(email, DeliveryWorld.StatusName(DeliverySpecs.Email, after.Number(TextColumns.EmailStatus)));
            Assert.Equal(teams, DeliveryWorld.StatusName(DeliverySpecs.Teams, after.Number(TextColumns.TeamsStatus)));
            string data = after.Text(TextColumns.Data);
            Assert.Equal(what == Meanwhile.TheOtherRunWrites, data.Contains("of the other"));
            Assert.Equal(teams == "failed", data.Contains(DeliverySpecs.TimedOut));

            // The trace names what the row says, and nothing a conflict has kept out of it.
            string[] named = what == Meanwhile.Nothing ? new[] { "email", "teams" }
                : what == Meanwhile.TheEpisodeCloses ? new[] { "email" }
                : new string[0];
            Assert.Equal(named, report.Channels.Select(channel => channel.Channel));
        }

        /// <summary>
        /// Whoever has not deleted the activity knows nothing the next clean-up could not find
        /// out as well. Another run may have sent the e-mail only now, and an end written over
        /// that would hide the activity for good.
        /// </summary>
        [Theory]
        [InlineData("there is no activity", 25)]
        [InlineData("nobody lets it be deleted", 73)]
        [InlineData("deleting it gets no answer", 73)]
        public void only_who_has_deleted_the_activity_writes_its_end_once_more(string why, int hours)
        {
            DeliveryWorld world = OnItsWay();
            if (why == "there is no activity")
            {
                world.Delivery.Activities.Remove(world.MentionId);
            }
            else
            {
                world.Delivery.Activities[world.MentionId] = 6;
                Func<string, bool> deletes = call => call.StartsWith(FakeDelivery.DeleteMail, StringComparison.Ordinal);
                world.Platform.FailWhen = why == "nobody lets it be deleted" ? deletes : null;
                world.Delivery.Unanswered = why == "deleting it gets no answer" ? deletes : null;
            }

            world.Platform.Advance(TimeSpan.FromHours(hours));
            int writes = 0;
            world.BeforeWrite = row =>
            {
                writes++;
                DeliveryWorld.Written(row);
            };
            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Null(report.Code);
            Assert.Empty(report.Channels);
            Assert.Equal(1, writes);
            Assert.Equal("sending", world.StatusOf(DeliverySpecs.Email));

            // Nobody is in between any more: now the end stays.
            world.BeforeWrite = null;
            world.Platform.Deliver(world.MentionId);
            Assert.Equal("failed", world.StatusOf(DeliverySpecs.Email));
        }

        [Theory]
        [InlineData(null)]
        [InlineData("")]
        [InlineData("no JSON")]
        [InlineData("{\"texts\":{\"email\":{\"subject\":\"old\"}},\"delivery\":{}")]
        [InlineData("[]")]
        [InlineData("null")]
        [InlineData("\"old\"")]
        [InlineData("{}")]
        [InlineData("{\"texts\":{\"email\":{\"subject\":\"old\"}}}")]
        [InlineData("{\"texts\":{\"email\":{\"subject\":\"old\"}},\"delivery\":null}")]
        [InlineData("{\"texts\":{\"email\":{\"subject\":\"old\"}},\"delivery\":[]}")]
        [InlineData("{\"texts\":{\"email\":{\"subject\":\"old\"}},\"delivery\":\"old\"}")]
        [InlineData("{\"delivery\":{\"inApp\":{\"notificationId\":\"old\"}}}")]
        [InlineData("{\"texts\":[],\"delivery\":{\"inApp\":{\"notificationId\":\"old\"}}}")]
        [InlineData("{\"texts\":7,\"delivery\":{\"inApp\":{\"notificationId\":\"old\"}}}")]
        public void data_without_both_parts_counts_as_empty(string data)
        {
            Assert.Equal("{\"texts\":{},\"delivery\":{\"email\":{\"on\":\"2026-01-15T08:00:07Z\"}}}", DataAfterConfirming(data));
        }

        [Fact]
        public void data_with_both_parts_stay()
        {
            Assert.Equal(
                "{\"texts\":{\"email\":{\"subject\":\"old\"}},\"delivery\":{\"email\":{\"on\":\"2026-01-15T08:00:07Z\"}}}",
                DataAfterConfirming("{\"delivery\":{},\"texts\":{\"email\":{\"subject\":\"old\"}}}"));
        }

        private static string DataAfterConfirming(string data)
        {
            DeliveryWorld world = OnItsWay();
            world.Delivery.Activities[world.MentionId] = 3;
            world.Platform.Row(world.MentionId).Values[TextColumns.Data] = data;
            world.Platform.Deliver(world.MentionId);
            Assert.Equal("delivered", world.StatusOf(DeliverySpecs.Email));
            return world.Platform.Row(world.MentionId).Values.Text(TextColumns.Data);
        }

        [Fact]
        public void a_run_that_gives_up_writes_nothing_over_a_row_that_has_changed()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.InApp);
            world.Platform.Advance(TimeSpan.FromHours(25));
            int seen = 0;
            world.Platform.BeforeCall = call =>
            {
                if (call.StartsWith("rows.update mention", StringComparison.Ordinal))
                {
                    seen++;
                    FakeRow row = world.Platform.Row(world.MentionId);
                    row.Values[TextColumns.InAppStatus] = ChannelStatuses.Delivered;
                    DeliveryWorld.Written(row);
                }
            };

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(1, seen);
            Assert.Null(report.Code);
            Assert.Empty(report.Channels);
            Assert.Equal(
                ChannelStatuses.Delivered,
                world.Platform.Row(world.MentionId).Values.Number(TextColumns.InAppStatus));
        }

        /// <summary>An e-mail nobody has confirmed yet, and these channels beside it that still wait.</summary>
        private static DeliveryWorld OnItsWay(params string[] pending)
        {
            DeliveryWorld world = DeliveryWorld.Usual(pending);
            world.Row[TextColumns.EmailStatus] = ChannelStatuses.Sending;
            return world;
        }

        [Fact]
        public void every_channel_says_how_long_it_took()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
            var takes = new Dictionary<string, int>
            {
                { "rows.query", 1000 },
                { FakeDelivery.AskRecord, 500 },
                { FakeDelivery.Grant, 7 },
                { FakeDelivery.Send, 20 },
                { FakeDelivery.CreateMail, 300 },
                { FakeDelivery.SendMail, 4000 },
                { FakeDelivery.Create, 50 },
            };
            world.BeforeCall = call => world.Platform.Advance(
                TimeSpan.FromMilliseconds(takes.Where(one => call.StartsWith(one.Key, StringComparison.Ordinal)).Sum(one => one.Value)));

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(new long[] { 7, 20, 4300, 50 }, report.Channels.Select(channel => channel.Milliseconds));
        }

        [Fact]
        public void an_episode_closed_during_the_delivery_stays_closed_and_gets_its_outcome()
        {
            DeliveryWorld world = DeliveryWorld.Usual();
            world.BeforeCall = call =>
            {
                if (call.StartsWith(FakeDelivery.Send, StringComparison.Ordinal))
                {
                    FakeRow row = world.Platform.Row(world.MentionId);
                    row.Values[TextColumns.EpisodeOpen] = false;
                    row.Version = "closed meanwhile";
                }
            };

            world.Platform.Deliver(world.MentionId);
            Assert.Equal(false, world.Row[TextColumns.EpisodeOpen]);
            Assert.Equal("delivered", world.StatusOf(DeliverySpecs.InApp));
        }

        // ---- who may be given what -------------------------------------------------------

        [Fact]
        public void nobody_hands_on_what_he_does_not_have()
        {
            // The share is given as SYSTEM. What the platform would ask of the person who
            // mentions somebody, the step has to ask.
            var refused = new Dictionary<string, Action<FakeDelivery>>
            {
                { "may not share", delivery => delivery.Sharers.Clear() },
                { "cannot read the record", delivery => delivery.Readers.Remove(DeliveryWorld.Actor) },
                { "is disabled", delivery => delivery.People[DeliveryWorld.Actor] = new DeliveryPerson(DeliveryWorld.ActorName, true) },
                { "is gone", delivery => delivery.People.Remove(DeliveryWorld.Actor) },
            };
            foreach (KeyValuePair<string, Action<FakeDelivery>> case1 in refused)
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Share, DeliverySpecs.InApp);
                case1.Value(world.Delivery);
                world.Platform.Deliver(world.MentionId);

                Assert.True(world.StatusOf(DeliverySpecs.Share) == "denied", case1.Key + ": " + world.StatusOf(DeliverySpecs.Share));
                Assert.Empty(world.RecipientShare);
                Assert.Equal(new[] { "notify" }, world.Delivery.Deeds);
            }
        }

        [Fact]
        public void a_record_of_the_organization_is_never_shared_and_read_by_privilege()
        {
            // Such a table has no owner of a row, and nothing in it can be shared.
            foreach (bool reads in new[] { false, true })
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Share, DeliverySpecs.InApp);
                DeliveryTable table = world.Delivery.Tables[TextWorld.Table];
                table.Ownership = "OrganizationOwned";
                world.Platform.AddUser(DeliveryWorld.Actor);
                world.Platform.AddUser(DeliveryWorld.Recipient);
                if (reads)
                {
                    world.Platform.User(DeliveryWorld.Recipient).Privileges.Add(table.ReadPrivilege);
                }

                world.Platform.Deliver(world.MentionId);
                Assert.Equal(reads ? "existing" : "denied", world.StatusOf(DeliverySpecs.Share));
                Assert.Equal(reads, world.Delivery.Notifications.Single().Body.Contains(DeliveryWorld.RecordName));
                Assert.DoesNotContain(world.Platform.AllCalls, call => call.StartsWith(FakeDelivery.AskAccess, StringComparison.Ordinal));
            }

            // Without a name for the privilege nobody can tell, so nobody reads.
            DeliveryWorld nameless = DeliveryWorld.Usual(DeliverySpecs.InApp);
            nameless.Delivery.Tables[TextWorld.Table].Ownership = "OrganizationOwned";
            nameless.Delivery.Tables[TextWorld.Table].ReadPrivilege = null;
            nameless.Platform.Deliver(nameless.MentionId);
            Assert.DoesNotContain(DeliveryWorld.RecordName, nameless.Delivery.Notifications.Single().Body);
        }

        // ---- the name of the record ------------------------------------------------------

        [Fact]
        public void who_cannot_read_the_record_never_learns_its_name()
        {
            var hidden = new Dictionary<string, Action<DeliveryWorld>>
            {
                { "no share, no role", world => world.Delivery.Sharers.Clear() },
                { "a share without effect", world => world.Delivery.WithRole.Clear() },
                {
                    "nobody can tell", world => world.Platform.FailWhen = call =>
                        call == FakeDelivery.AskAccess + " " + DeliveryWorld.Recipient.ToString("D")
                },
            };
            foreach (KeyValuePair<string, Action<DeliveryWorld>> case1 in hidden)
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
                case1.Value(world);
                world.Platform.Deliver(world.MentionId);
                Assert.Equal(3, world.Delivery.Deeds.Count(deed => deed == "notify" || deed == "sendEmail" || deed == "createTeamsMessage"));
                AssertSilent(world, DeliveryWorld.RecordName, case1.Key);
            }
        }

        [Fact]
        public void a_name_no_message_may_hold_is_not_even_read()
        {
            var closed = new Dictionary<string, Action<DeliveryTable>>
            {
                // The control sits on the primary name: the name is the text of the field.
                { "the field itself", table => table.PrimaryNameColumn = TextWorld.Field },

                // Reading the record is not reading a column that column security protects.
                { "a protected column", table => table.IsPrimaryNameSecured = true },
                { "nobody knows what is protected", table => table.IsPrimaryNameSecured = null },
            };
            foreach (KeyValuePair<string, Action<DeliveryTable>> case1 in closed)
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
                case1.Value(world.Delivery.Tables[TextWorld.Table]);
                world.Platform.Deliver(world.MentionId);
                AssertSilent(world, DeliveryWorld.RecordName, case1.Key);
                Assert.Contains("Account: Account", world.Delivery.Notifications.Single().Body, StringComparison.Ordinal);
                Assert.Contains(FakeDelivery.AskRecord + " " + TextWorld.Table + " without name", world.Platform.AllCalls);
            }

            DeliveryWorld open = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
            open.Platform.Deliver(open.MentionId);
            Assert.Contains(DeliveryWorld.RecordName, open.Delivery.Notifications.Single().Body, StringComparison.Ordinal);
        }

        // ---- texts -----------------------------------------------------------------------

        [Fact]
        public void a_name_stays_the_text_it_is()
        {
            const string Nasty = "<script>alert(\"1\")</script> & {{actor}} [x](https://evil.example.com)";
            DeliveryWorld world = DeliveryWorld.Usual();
            world.Delivery.People[DeliveryWorld.Actor] = new DeliveryPerson("A\r\n\r\nB <b>", false);
            world.Delivery.AddRecord(TextWorld.Table, TextWorld.RecordId, Nasty);
            world.Platform.Deliver(world.MentionId);

            InAppMessage message = world.Delivery.Notifications.Single();
            Assert.Equal("A B <b> mentioned you", message.Title);
            Assert.Equal("Account: " + Nasty + ", field “Description”", message.Body);
            Assert.Equal("?pagetype=entityrecord&etn=account&id=" + TextWorld.RecordId, message.Link);

            Dictionary<string, string> handedOver = world.Delivery.Created.Single().Value.ToDictionary(column => column.Key, column => column.Value);
            Assert.Equal(message.Body, handedOver["ayonto_body"]);
            Assert.Equal(
                "https://org.example.com/main.aspx?pagetype=entityrecord&etn=account&id=" + TextWorld.RecordId,
                handedOver["ayonto_link"]);
        }

        [Fact]
        public void a_question_about_languages_that_fails_costs_no_message()
        {
            foreach (string asked in new[] { FakeDelivery.AskLanguage, FakeDelivery.AskBaseLanguage })
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.InApp);
                world.Delivery.Tables[TextWorld.Table].TableLabels = new Dictionary<int, string> { { 1036, "Compte" } };
                world.Delivery.Languages[DeliveryWorld.Recipient] = 1031;
                world.Delivery.Language = 1036;
                world.Platform.FailWhen = call => call == asked;
                world.Platform.Deliver(world.MentionId);

                InAppMessage message = world.Delivery.Notifications.Single();
                bool language = asked == FakeDelivery.AskLanguage;
                Assert.Equal("Erika Muster " + (language ? "mentioned you" : "hat Sie erwähnt"), message.Title);
                Assert.StartsWith(language ? "Compte: " : "account: ", message.Body, StringComparison.Ordinal);
                Assert.Equal("delivered", world.StatusOf(DeliverySpecs.InApp));
            }
        }

        // ---- the trace -------------------------------------------------------------------

        [Fact]
        public void the_trace_names_channels_and_codes_and_nothing_of_the_content()
        {
            var line = new Regex(
                "^ayonto_text step=delivery( (share|inApp|email|teams)=(ok|[A-Z_]+)(:[A-Za-z0-9`]+)?/[0-9]+)*( code=INTERNAL type=[A-Za-z0-9`]+)? ms=[0-9]+$",
                RegexOptions.CultureInvariant);
            string[] secrets =
            {
                DeliveryWorld.RecordName, "Erika", "Dana", "Account", "Description", TextWorld.RecordId, "example.com",
                DeliveryWorld.Actor.ToString("D"), DeliveryWorld.Recipient.ToString("D"),
            };
            int calls = 0;
            DeliveryWorld counted = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
            counted.Platform.FailWhen = call =>
            {
                calls++;
                return false;
            };
            counted.Platform.Deliver(counted.MentionId);
            var seen = new HashSet<string>(counted.Platform.Trace, StringComparer.Ordinal);
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
                int number = -1;
                world.Platform.FailWhen = call => ++number == at;
                world.Platform.Deliver(world.MentionId);
                seen.UnionWith(world.Platform.Trace);
            }

            Assert.True(seen.Count >= 6, "only " + seen.Count + " different lines");
            Assert.Contains("ayonto_text step=delivery share=ok/0 inApp=ok/0 email=ok/0 teams=ok/0 ms=0", seen);
            foreach (string text in seen)
            {
                // The step's own writes run through the write protection, which has its line too.
                Assert.True(line.IsMatch(text) || text == "ayonto_text step=writeProtection ms=0", text);
                Assert.All(secrets, secret => Assert.DoesNotContain(secret, text, StringComparison.OrdinalIgnoreCase));
            }
        }

        [Fact]
        public void an_unexpected_error_leaves_the_mention_to_the_clean_up()
        {
            // The row cannot be read: the step cannot say anything about any channel.
            DeliveryWorld unread = DeliveryWorld.Usual();
            unread.Platform.FailWhen = call => call.StartsWith("rows.query", StringComparison.Ordinal);
            StepReport report = unread.Platform.Deliver(unread.MentionId);
            Assert.Equal(TextErrors.Internal, report.Code);
            Assert.NotNull(report.ExceptionType);
            Assert.Empty(report.Channels);
            Assert.Equal("pending", unread.StatusOf(DeliverySpecs.InApp));

            // The outcome cannot be written: what went out went out, and nobody says it did not.
            DeliveryWorld unwritten = DeliveryWorld.Usual(DeliverySpecs.InApp);
            unwritten.Platform.FailWhen = call => call.StartsWith("rows.update", StringComparison.Ordinal);
            report = unwritten.Platform.Deliver(unwritten.MentionId);
            Assert.Equal(TextErrors.Internal, report.Code);
            Assert.Equal("inApp", report.Channels.Single().Channel);
            Assert.Single(unwritten.Delivery.Notifications);
            Assert.Equal("pending", unwritten.StatusOf(DeliverySpecs.InApp));
        }

        /// <summary>The job ends well, so this line is all anybody will ever see of the failure.</summary>
        [Theory]
        [InlineData("rows.query", "ayonto_text step=delivery code=INTERNAL type=TimeoutException ms=0")]
        [InlineData(
            "rows.update",
            "ayonto_text step=delivery inApp=ok/0 teams=TEAMS_NOT_INSTALLED/0 code=INTERNAL type=TimeoutException ms=0")]
        public void what_stops_a_whole_run_is_in_the_trace_by_its_type_and_never_by_its_text(string fails, string line)
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.InApp, DeliverySpecs.Teams);
            world.Delivery.OtherTables.Clear();
            world.Platform.FailWhen = call =>
            {
                if (call.StartsWith(fails, StringComparison.Ordinal))
                {
                    throw new TimeoutException("Dana Winter could not be told about Example Ltd");
                }

                return false;
            };
            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(TextErrors.Internal, report.Code);
            Assert.Equal(line, world.Platform.Trace.Last());
            Assert.All(world.Platform.Trace, text => Assert.DoesNotContain("Dana Winter", text));
            Assert.All(world.Platform.Trace, text => Assert.DoesNotContain("Example Ltd", text));
        }

        [Fact]
        public void the_actor_is_looked_up_once()
        {
            DeliveryWorld world = DeliveryWorld.Usual();
            world.Platform.Deliver(world.MentionId);
            Assert.Single(world.Platform.AllCalls, AskActor);
        }

        private static void AssertSilent(DeliveryWorld world, string secret, string where)
        {
            foreach (string text in world.Done().Concat(world.Platform.Trace))
            {
                Assert.True(text.IndexOf(secret, StringComparison.Ordinal) < 0, where + ": " + text);
            }
        }
    }
}
