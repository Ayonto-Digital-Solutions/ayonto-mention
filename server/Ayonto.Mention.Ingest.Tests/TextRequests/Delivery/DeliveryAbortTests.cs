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
    /// step is gone after it.
    /// </summary>
    public sealed class DeliveryAbortTests
    {
        public enum Way
        {
            OnlyThisCallFails,
            NothingWorksFromHereOn,
            NothingWorksAfterIt,
            ThisCallWorksAndReportsAnError,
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
                    Assert.True(gained.Count == 0, where + ": failed, and shared all the same");
                }
            }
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

                foreach (string deed in new[] { "grantRead", "revokeRead", "notify", "createTeamsMessage" })
                {
                    Assert.True(world.Delivery.Deeds.Count(made => made == deed) <= 1, where + ": " + deed + " twice");
                }

                // Only the model of the delivery can do its work and report an error.
                bool oneFailed = way == Way.OnlyThisCallFails
                    || (way == Way.ThisCallWorksAndReportsAnError && !failed.StartsWith("rows.", StringComparison.Ordinal));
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
                        world.Row[TextColumns.ShareStatus] = ShareStatuses.Revoked;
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
            DeliveryWorld world = DeliveryWorld.Usual();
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
            if (way == Way.ThisCallWorksAndReportsAnError)
            {
                world.Delivery.FailsAfterwards = call => number == at;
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
