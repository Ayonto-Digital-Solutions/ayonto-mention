using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using Ayonto.Mention.Ingest.TextRequests;
using Ayonto.Mention.Ingest.TextRequests.Platform;
using Microsoft.Crm.Sdk.Messages;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Ayonto.Mention.Ingest
{
    /// <summary>
    /// The request plug-in of the tool table `ayonto_text`: one type for all of its steps.
    ///
    /// The platform loads this class for every step registered on the table: the guard
    /// and the processing of a create, the protection of update, delete and restore, and
    /// the result of a retrieve. Which of them a call is, this class does not decide. It
    /// takes the execution context apart, hands <see cref="TextRequestSteps"/> a call
    /// without any SDK type, carries back what the step changed, and turns the one kind
    /// of exception the steps end in into the one the platform reports.
    ///
    /// **A registration the contract does not know fails.** The steps recognise a call by
    /// message, stage, mode and table; anything else ends as `INTERNAL`. A step somebody
    /// registered by hand on another table or stage can therefore do nothing, least of
    /// all something the checks of the right step would have refused.
    ///
    /// **What is static here, and why.** Two things outlive a call: what the metadata
    /// said, for five minutes, and the id of the SYSTEM user. Both are kept per
    /// organization, since nothing says one process serves only one.
    ///
    /// Nothing this class or the steps write into the trace is content: no Markdown, no
    /// plain text, no name. A line names the step, the kind and id of the request, the
    /// code and the duration, and for an unexpected error the type of the exception.
    /// </summary>
    public sealed class TextRequestPlugin : IPlugin
    {
        private const string TargetParameter = "Target";
        private const string ColumnSetParameter = "ColumnSet";
        private const string DeliveredParameter = "BusinessEntity";

        private static readonly ConcurrentDictionary<Guid, HostMetadataCache> Caches =
            new ConcurrentDictionary<Guid, HostMetadataCache>();

        private static readonly ConcurrentDictionary<Guid, Guid> SystemUsers = new ConcurrentDictionary<Guid, Guid>();

        public TextRequestPlugin()
        {
        }

        /// <summary>
        /// The constructor the platform prefers. The steps carry no configuration: every
        /// value the plug-in works with is a constant of the contract.
        /// </summary>
        public TextRequestPlugin(string unsecureConfiguration, string secureConfiguration)
        {
        }

        public void Execute(IServiceProvider serviceProvider)
        {
            if (serviceProvider == null)
            {
                throw new ArgumentNullException(nameof(serviceProvider));
            }

            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            if (trace == null || context == null || factory == null)
            {
                throw new InvalidPluginExecutionException(new TextProtocolException(TextErrors.Internal).Message);
            }

            // The one clock: read once per step, in UTC.
            DateTime now = DateTime.UtcNow;
            Stopwatch watch = Stopwatch.StartNew();
            try
            {
                StepReport report = Run(context, factory, now, () => watch.ElapsedMilliseconds);
                Note(trace, report.TraceLine(watch.ElapsedMilliseconds));
            }
            catch (TextProtocolException refused)
            {
                Note(trace, refused.TraceLine(watch.ElapsedMilliseconds));
                throw new InvalidPluginExecutionException(refused.Message);
            }
            catch (Exception unexpected)
            {
                // Outside the steps only this class itself can fail. The caller learns the
                // code, the trace the type, and neither the text of the exception.
                var wrapped = new TextProtocolException(TextErrors.Internal, null, unexpected);
                Note(trace, wrapped.TraceLine(watch.ElapsedMilliseconds));
                throw new InvalidPluginExecutionException(wrapped.Message);
            }
        }

        /// <summary>
        /// Writes one line to the trace. A trace that fails changes nothing: a step that
        /// is done stays done, and a refusal keeps its code and its form.
        /// </summary>
        private static void Note(ITracingService trace, string line)
        {
            try
            {
                trace.Trace("{0}", line);
            }
            catch (Exception)
            {
                // Nothing to do, and nowhere to say so.
            }
        }

        private static StepReport Run(
            IPluginExecutionContext context,
            IOrganizationServiceFactory factory,
            DateTime now,
            Func<long> elapsedMilliseconds)
        {
            // "When called in a plug-in, a `null` value indicates the SYSTEM user."
            // https://learn.microsoft.com/dotnet/api/microsoft.xrm.sdk.iorganizationservicefactory.createorganizationservice
            IOrganizationService system = factory.CreateOrganizationService(null);
            Guid systemUserId = SystemUsers.GetOrAdd(
                context.OrganizationId,
                organization => ((WhoAmIResponse)system.Execute(new WhoAmIRequest())).UserId);
            HostMetadataCache cache = Caches.GetOrAdd(context.OrganizationId, organization => new HostMetadataCache());

            var services = new TextServices(
                new PlatformTextRows(system),
                new PlatformHostRecords(factory, system),
                new PlatformRights(system),
                new HostMetadata(new PlatformMetadata(system), cache),
                new PlatformDelivery(factory, system),
                systemUserId);

            var call = new StepCall
            {
                Message = context.MessageName,
                Stage = context.Stage,
                Mode = context.Mode,
                Table = context.PrimaryEntityName,
                UserId = context.UserId,
                InitiatingUserId = context.InitiatingUserId,
                Ancestors = Ancestors(context),
                MarkOwnWrites = () => context.SharedVariables[TextRules.OwnWriteVariable] = true,
                ElapsedMilliseconds = elapsedMilliseconds,
            };

            object target;
            context.InputParameters.TryGetValue(TargetParameter, out target);
            var written = target as Entity;
            var named = target as EntityReference;
            RowValues before = null;
            if (written != null)
            {
                call.Target = PlatformValues.FromTarget(written);
                call.TargetId = written.Id == Guid.Empty ? (Guid?)null : written.Id;
                before = call.Target.Copy();
            }
            else if (named != null)
            {
                call.TargetId = named.Id == Guid.Empty ? (Guid?)null : named.Id;
                object key;
                if (named.KeyAttributes != null && named.KeyAttributes.TryGetValue(TextColumns.Key, out key))
                {
                    call.TargetKey = key as string;
                }
            }

            object output;
            context.OutputParameters.TryGetValue(DeliveredParameter, out output);
            var delivered = output as Entity;
            RowValues deliveredBefore = null;
            if (delivered != null)
            {
                call.Delivered = PlatformValues.FromEntity(delivered);
                call.DeliveredId = delivered.Id == Guid.Empty ? (Guid?)null : delivered.Id;
                call.RequestedColumns = RequestedColumns(context);
                deliveredBefore = call.Delivered.Copy();
            }

            StepReport report = TextRequestSteps.Run(call, services, now);

            if (written != null)
            {
                PlatformValues.CopyChanges(before, call.Target, written);
            }

            if (delivered != null)
            {
                PlatformValues.CopyChanges(deliveredBefore, call.Delivered, delivered);
            }

            return report;
        }

        /// <summary>The contexts this call was made from, the nearest first.</summary>
        private static List<AncestorStep> Ancestors(IPluginExecutionContext context)
        {
            var ancestors = new List<AncestorStep>();
            for (IPluginExecutionContext parent = context.ParentContext; parent != null; parent = parent.ParentContext)
            {
                ancestors.Add(new AncestorStep(
                    parent.PrimaryEntityName,
                    parent.SharedVariables != null && parent.SharedVariables.Contains(TextRules.OwnWriteVariable)));
            }

            return ancestors;
        }

        /// <summary>The columns a retrieve asked for, or null if it asked for all.</summary>
        private static IReadOnlyCollection<string> RequestedColumns(IPluginExecutionContext context)
        {
            object value;
            context.InputParameters.TryGetValue(ColumnSetParameter, out value);
            var columns = value as ColumnSet;
            if (columns == null || columns.AllColumns)
            {
                return null;
            }

            return new List<string>(columns.Columns);
        }
    }
}
