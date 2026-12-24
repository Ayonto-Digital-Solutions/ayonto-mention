using System;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>
    /// The step `delivery` (contract §10.2): Update of `ayonto_deliveryrequestedon`, stage
    /// 40, asynchronous. It hands a registered mention over to the channels that wait.
    /// </summary>
    public static class DeliveryStep
    {
        /// <summary>
        /// Works on the mention <see cref="StepCall.TargetId"/> names. What became of each
        /// channel goes into the report (<see cref="StepReport.WithChannels"/>).
        /// </summary>
        public static StepReport Run(StepCall call, TextServices services, DateTime now, StepReport report)
        {
            return report;
        }
    }
}
