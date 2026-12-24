using System;
using System.Collections.Generic;
using System.Linq;
using Ayonto.Mention.Ingest.TextRequests;
using Xunit;

namespace Ayonto.Mention.Ingest.Tests.Text
{
    /// <summary>
    /// What stays behind if a delivery goes wrong at any point (contract §10.2): a share of
    /// the tool is never there without `granted` in the row of its mention, a share that was
    /// there before is never touched, and the step ends well whatever happens.
    ///
    /// The three ways a call can go wrong are tried at every single call of a run: only
    /// this call fails; the step is gone from this call on; the call did its work, and the
    /// step is gone after it. And the two ways a call of the delivery's own port gets no
    /// answer: it has worked, or it has not. A write without an answer counts as one that
    /// failed (contract §10.2), so the rows need no way of their own.
    ///
    /// After each of them two things still have to work: the next run of the step confirms
    /// the e-mail and never sends one, and `shares.revoke` finds every share the tool gave.
    /// </summary>
    public sealed class DeliveryAbortTests
    {
        public enum Way
        {
            OnlyThisCallFails,
            NothingWorksFromHereOn,
            NothingWorksAfterIt,
            ThisCallWorksAndGetsNoAnswer,
            ThisCallGetsNoAnswer,
        }

        /// <summary>What a run can find, each with what the recipient has at the record already.</summary>
        private static readonly KeyValuePair<string, Action<DeliveryWorld>>[] Situations =
        {
            Situation("the share has an effect", world => { }),
            Situation("the share has no effect", world => world.Delivery.WithRole.Clear()),
            Situation("the recipient reads already", world => world.Delivery.Readers.Add(DeliveryWorld.Recipient)),
            Situation("the actor may not share", world => world.Delivery.Sharers.Clear()),
            Situation("a share to read was there", world =>
            {
                world.Delivery.WithRole.Clear();
                world.RecipientShare.Add(ShareRights.Read);
            }),
            Situation("a share to write was there", world => world.RecipientShare.Add(ShareRights.Write)),
            Situation("somebody shares more meanwhile", world => ShareMoreMeanwhile(world)),
            Situation("somebody shares more meanwhile, without effect", world =>
            {
                world.Delivery.WithRole.Clear();
                ShareMoreMeanwhile(world);
            }),
        };

        public static IEnumerable<object[]> EverySituationAndWay()
        {
            return Situations.SelectMany(
                situation => Enum.GetValues(typeof(Way)).Cast<Way>(),
                (situation, way) => new object[] { situation.Key, way });
        }

        [Theory]
        [MemberData(nameof(EverySituationAndWay))]
        public void no_share_of_the_tool_stays_without_granted_in_its_row(string situation, Way way)
        {
            int calls = CallsOf(situation);
            Assert.True(calls >= 8, "a run with only " + calls + " calls");
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = Prepared(situation);
                var before = new SortedSet<string>(world.RecipientShare, StringComparer.Ordinal);
                string failed = Run(world, at, way);

                string where = situation + ", " + way + " at call " + at + ": " + failed;
                List<string> gained = world.RecipientShare.Except(before).ToList();
                if (gained.Contains(ShareRights.Read))
                {
                    Assert.True(world.StatusOf(DeliverySpecs.Share) == "granted", where + ": shared, and the row says " + world.StatusOf(DeliverySpecs.Share));
                }

                Assert.True(before.IsSubsetOf(world.RecipientShare), where + ": a share that was there before is gone");
                if (before.Count > 0)
                {
                    Assert.True(gained.Count == 0, where + ": the tool added to a share of somebody else");
                }

                if (world.StatusOf(DeliverySpecs.Share) == "failed")
                {
                    Assert.False(gained.Contains(ShareRights.Read), where + ": failed, and shared all the same");
                }
            }
        }

        /// <summary>
        /// As soon as there can be an e-mail the row says `sending`, and whoever comes after
        /// the broken run confirms it, removes the activity and sends nothing.
        /// </summary>
        [Theory]
        [MemberData(nameof(EverySituationAndWay))]
        public void what_a_broken_run_leaves_the_next_one_and_a_revoke_clear_up(string situation, Way way)
        {
            int calls = CallsOf(situation);
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = Prepared(situation);
                FakeDelivery delivery = world.Delivery;
                var before = new SortedSet<string>(world.RecipientShare, StringComparer.Ordinal);
                string failed = Run(world, at, way);
                string where = situation + ", " + way + " at call " + at + ": " + failed;
                if (delivery.Activities.Count > 0)
                {
                    Assert.True(world.StatusOf(DeliverySpecs.Email) == "sending", where + ": an e-mail, and the row says " + world.StatusOf(DeliverySpecs.Email));
                }

                int sent = delivery.Sent.Count;
                int messages = delivery.Notifications.Count + delivery.Created.Count;
                foreach (Guid activity in delivery.Sent.Where(delivery.Activities.ContainsKey))
                {
                    delivery.Activities[activity] = 3;
                }

                world.Platform.FailWhen = null;
                delivery.FailsAfterwards = null;
                delivery.Unanswered = null;
                world.Platform.Advance(TimeSpan.FromHours(25));
                world.Platform.Deliver(world.MentionId);

                Assert.True(delivery.Activities.Count == 0, where + ": an activity stays behind");
                Assert.True(delivery.Sent.Count == sent, where + ": the next run sent an e-mail");
                Assert.True(delivery.Notifications.Count + delivery.Created.Count == messages, where + ": the next run sent a message");
                Assert.DoesNotContain("pending", DeliverySpecs.Order.Select(world.StatusOf));
                Assert.NotEqual("sending", world.StatusOf(DeliverySpecs.Email));

                world.RevokeShares().AssertDone();
                Assert.NotEqual("granted", world.StatusOf(DeliverySpecs.Share));
                if (!world.RecipientShare.Contains(ShareRights.Write))
                {
                    Assert.True(before.SetEquals(world.RecipientShare), where + ": a share of the tool outlives the revoke");
                }
            }
        }

        /// <summary>
        /// The platform can start a job once more right away, long before the 24 hours are
        /// over. A notification may then go out twice, if the first run broke off before the
        /// e-mail was on `sending` (contract §10.2). An e-mail never does.
        /// </summary>
        [Theory]
        [MemberData(nameof(EverySituationAndWay))]
        public void a_run_started_again_at_once_sends_no_second_e_mail(string situation, Way way)
        {
            int calls = CallsOf(situation);
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = Prepared(situation);
                FakeDelivery delivery = world.Delivery;
                var before = new SortedSet<string>(world.RecipientShare, StringComparer.Ordinal);
                string failed = Run(world, at, way);
                string where = situation + ", " + way + " at call " + at + ": " + failed;
                bool untried = world.StatusOf(DeliverySpecs.Email) == "pending";

                world.Platform.FailWhen = null;
                delivery.FailsAfterwards = null;
                delivery.Unanswered = null;
                world.Platform.Deliver(world.MentionId);
                foreach (string deed in new[] { "createEmail", "sendEmail" })
                {
                    Assert.True(delivery.Deeds.Count(made => made == deed) <= 1, where + ": " + deed + " twice");
                }

                Assert.True(delivery.Notifications.Count <= 1 || untried, where + ": a notification beside an e-mail that was tried");
                if (delivery.Activities.Count > 0)
                {
                    Assert.True(world.StatusOf(DeliverySpecs.Email) == "sending", where + ": an e-mail nobody will find");
                }

                if (world.RecipientShare.Except(before).Contains(ShareRights.Read))
                {
                    Assert.True(world.StatusOf(DeliverySpecs.Share) == "granted", where + ": a share nobody will find");
                }

                world.Platform.Advance(TimeSpan.FromHours(73));
                world.Platform.Deliver(world.MentionId);
                world.RevokeShares().AssertDone();
                Assert.True(delivery.Activities.Count == 0, where + ": an activity stays behind");
                Assert.True(delivery.Sent.Count <= 1, where + ": sent twice");
                if (!world.RecipientShare.Contains(ShareRights.Write))
                {
                    Assert.True(before.SetEquals(world.RecipientShare), where + ": a share of the tool outlives the revoke");
                }
            }
        }

        /// <summary>A share that comes to be after nobody waits for it any more (contract §10.2, `run.unanswered`).</summary>
        [Fact]
        public void a_share_that_comes_late_is_found_by_the_revoke()
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Share);
            world.Delivery.Unanswered = call => call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal);
            world.Platform.Deliver(world.MentionId);
            Assert.Empty(world.RecipientShare);
            Assert.Equal("granted", world.StatusOf(DeliverySpecs.Share));

            world.Delivery.Unanswered = null;
            world.RecipientShare.Add(ShareRights.Read);
            world.RevokeShares().AssertDone();
            Assert.Empty(world.RecipientShare);
            Assert.Equal("revoked", world.StatusOf(DeliverySpecs.Share));
        }

        /// <summary>Each channel is tried at most once, and what one of them meets does not stop the others.</summary>
        [Theory]
        [MemberData(nameof(EverySituationAndWay))]
        public void nothing_goes_out_twice_and_one_failed_call_stops_one_channel_at_most(string situation, Way way)
        {
            int calls = CallsOf(situation);
            for (int at = 0; at < calls; at++)
            {
                DeliveryWorld world = Prepared(situation);
                string failed = Run(world, at, way);
                string where = situation + ", " + way + " at call " + at + ": " + failed;

                foreach (string deed in new[] { "grantRead", "revokeRead", "notify", "createEmail", "sendEmail", "deleteEmail", "createTeamsMessage" })
                {
                    Assert.True(world.Delivery.Deeds.Count(made => made == deed) <= 1, where + ": " + deed + " twice");
                }

                // Only the model of the delivery can leave a call without an answer.
                bool oneFailed = way == Way.OnlyThisCallFails
                    || ((way == Way.ThisCallWorksAndGetsNoAnswer || way == Way.ThisCallGetsNoAnswer)
                        && !failed.StartsWith("rows.", StringComparison.Ordinal));
                if (!oneFailed)
                {
                    continue;
                }

                int messages = world.Delivery.Notifications.Count + world.Delivery.Created.Count;
                if (IsCommon(failed))
                {
                    // What holds for every channel could not be told: nothing goes out.
                    Assert.True(world.Delivery.Deeds.Count == 0, where + ": something went out");
                }
                else
                {
                    Assert.True(messages >= 1, where + ": both messages stayed behind");
                }

                List<string> done = world.Done();
                if (done.Count > 0 && done.Last() != DeliveryWorld.FailedWrite)
                {
                    // A run that could write says for every channel what became of it.
                    Assert.DoesNotContain("pending", DeliverySpecs.Order.Select(world.StatusOf));
                }
            }
        }

        /// <summary>The one way left (contract §10.2): `shares.revoke` runs between the note in the row and the share, and the step is gone before its last write.</summary>
        [Fact]
        public void a_revoke_between_the_note_and_the_share_leaves_a_share_only_if_the_step_dies_as_well()
        {
            foreach (bool dies in new[] { false, true })
            {
                DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Share);
                bool gone = false;
                world.Platform.FailWhen = call => gone;
                world.BeforeCall = call =>
                {
                    if (call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal))
                    {
                        Assert.Equal("granted", world.StatusOf(DeliverySpecs.Share));
                        world.RevokeShares().AssertDone();
                        Assert.Equal("revoked", world.StatusOf(DeliverySpecs.Share));
                    }
                    else if (dies && world.Delivery.Deeds.Contains("grantRead"))
                    {
                        gone = true;
                    }
                };

                world.Platform.Deliver(world.MentionId);
                Assert.Equal(new[] { ShareRights.Read }, world.RecipientShare);
                Assert.Equal(dies ? "revoked" : "granted", world.StatusOf(DeliverySpecs.Share));
            }
        }

        private static KeyValuePair<string, Action<DeliveryWorld>> Situation(string name, Action<DeliveryWorld> prepare)
        {
            return new KeyValuePair<string, Action<DeliveryWorld>>(name, prepare);
        }

        private static void ShareMoreMeanwhile(DeliveryWorld world)
        {
            world.BeforeCall = call =>
            {
                if (call.StartsWith(FakeDelivery.Grant, StringComparison.Ordinal))
                {
                    world.RecipientShare.Add(ShareRights.Write);
                }
            };
        }

        private static DeliveryWorld Prepared(string situation)
        {
            DeliveryWorld world = DeliveryWorld.Usual(DeliverySpecs.Order.ToArray());
            Situations.Single(item => item.Key == situation).Value(world);
            return world;
        }

        private static int CallsOf(string situation)
        {
            DeliveryWorld world = Prepared(situation);
            int calls = 0;
            world.Platform.FailWhen = call =>
            {
                calls++;
                return false;
            };
            world.Platform.Deliver(world.MentionId);
            return calls;
        }

        /// <summary>Runs the step with this call going wrong, and says which one it was. That it returns at all is the rule `alwaysSuccessfully`.</summary>
        private static string Run(DeliveryWorld world, int at, Way way)
        {
            int number = -1;
            string failed = null;
            world.Platform.FailWhen = call =>
            {
                number++;
                if (number == at)
                {
                    failed = call;
                }

                switch (way)
                {
                    case Way.OnlyThisCallFails:
                        return number == at;
                    case Way.NothingWorksFromHereOn:
                        return number >= at;
                    case Way.NothingWorksAfterIt:
                        return number > at;
                    default:
                        return false;
                }
            };
            if (way == Way.ThisCallWorksAndGetsNoAnswer)
            {
                world.Delivery.FailsAfterwards = call => number == at;
            }
            else if (way == Way.ThisCallGetsNoAnswer)
            {
                world.Delivery.Unanswered = call => number == at;
            }

            StepReport report = world.Platform.Deliver(world.MentionId);
            Assert.Equal(StepSpecs.Delivery, report.Step);
            Assert.NotNull(failed);
            return failed;
        }

        private static bool IsCommon(string call)
        {
            return call.StartsWith("rows.query", StringComparison.Ordinal)
                || call.StartsWith(FakeDelivery.AskTable, StringComparison.Ordinal)
                || call.StartsWith(FakeDelivery.AskRecord, StringComparison.Ordinal)
                || call == FakeDelivery.AskPerson + " " + DeliveryWorld.Recipient.ToString("D");
        }
    }
}
