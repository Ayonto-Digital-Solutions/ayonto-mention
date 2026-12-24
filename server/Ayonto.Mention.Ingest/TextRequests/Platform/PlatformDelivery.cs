using Microsoft.Xrm.Sdk;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>The accesses of the delivery, carried across to the SDK. It decides nothing.</summary>
    internal sealed class PlatformDelivery : IDeliveryPlatform
    {
        private readonly IOrganizationServiceFactory _factory;
        private readonly IOrganizationService _system;

        public PlatformDelivery(IOrganizationServiceFactory factory, IOrganizationService system)
        {
            _factory = factory;
            _system = system;
        }
    }
}
