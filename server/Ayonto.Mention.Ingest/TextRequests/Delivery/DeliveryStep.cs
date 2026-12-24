using System;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The step `delivery` (contract §10.2): Update of `ayonto_deliveryrequestedon`, stage
    /// 40, asynchronous. It hands a registered mention over to the channels that wait, and
    /// confirms an e-mail an earlier run has handed over.
    ///
    /// **It always ends well.** The platform starts a job that failed once more, and
    /// everything that went out the first time would go out again. That is why this is one
    /// of the few places that catch what a service call throws: outside a transaction
    /// nothing is lost by it but the call itself.
    /// </summary>
    public static class DeliveryStep
    {
        /// <summary>
        /// Works on the mention <see cref="StepCall.TargetId"/> names. What became of each
        /// channel goes into the report (<see cref="StepReport.WithChannels"/>).
        /// </summary>
        public static StepReport Run(StepCall call, TextServices services, DateTime now, StepReport report)
        {
            var delivery = new MentionDelivery(call, services, now);
            Attempt all = Attempt.At(delivery.Run);

            // The job ends well, so the trace is the only place that says what went wrong. The
            // channels stay in it: they were through before.
            return (all.Failed ? report.WithFailure(all.Failure) : report).WithChannels(delivery.Reports);
        }
    }

    /// <summary>
    /// One try at something that may fail, and what came of it. Only here does the
    /// delivery catch anything, apart from its adapter, which puts a refusal of the platform
    /// into an exception of its own. What a failure means is decided where the try was made.
    /// </summary>
    internal sealed class Attempt
    {
        private Attempt(Exception failure)
        {
            Failure = failure;
        }

        /// <summary>What was thrown, or null. The trace may name its type, never its text.</summary>
        public Exception Failure { get; }

        public bool Failed
        {
            get { return Failure != null; }
        }

        /// <summary>The platform refused, so nothing has happened. A failure without this is a call without an answer.</summary>
        public bool Refused
        {
            get { return Failure is PlatformRefusedException; }
        }

        public static Attempt At(Action work)
        {
            try
            {
                work();
                return new Attempt(null);
            }
            catch (Exception failure)
            {
                return new Attempt(failure);
            }
        }

        /// <summary>The same for a question. If it fails, the answer is the one that says nothing.</summary>
        public static Attempt At<T>(Func<T> question, out T answer)
        {
            T found = default(T);
            Attempt attempt = At(() => { found = question(); });
            answer = attempt.Failed ? default(T) : found;
            return attempt;
        }

        /// <summary>
        /// A write that depends on the row version. False: somebody has changed the row, and
        /// nothing was written. Every other failure goes on.
        /// </summary>
        public static bool WithoutConflict(Action write)
        {
            try
            {
                write();
                return true;
            }
            catch (RowConflictException)
            {
                return false;
            }
        }
    }
}
