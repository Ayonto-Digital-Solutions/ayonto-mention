using System;
using System.Collections.Generic;

namespace Ayonto.Mention.Ingest.TextRequests
{
    /// <summary>A registration of the plug-in type that the contract does not know.</summary>
    public sealed class RegistrationNotInContractException : Exception
    {
        public RegistrationNotInContractException()
        {
        }

        public RegistrationNotInContractException(string message)
            : base(message)
        {
        }

        public RegistrationNotInContractException(string message, Exception innerException)
            : base(message, innerException)
        {
        }
    }

    /// <summary>
    /// The steps of the plug-in (contract §6.2, §10.2), found by message, stage, mode and
    /// table. This is all of the plug-in that decides anything; the class the platform
    /// loads only fills a <see cref="StepCall"/> and carries the outcome back.
    ///
    /// The time is a parameter. It is read once per step, in UTC, and every time a
    /// request writes is this one value.
    /// </summary>
    public static class TextRequestSteps
    {
        /// <summary>
        /// Runs the step the call belongs to. Every way out that is not a return is a
        /// <see cref="TextProtocolException"/>: a violation of the protocol with its code,
        /// the expected conflict at a service row as `CONCURRENT_UPDATE`, and everything
        /// else as `INTERNAL`.
        /// </summary>
        public static StepReport Run(StepCall call, TextServices services, DateTime now)
        {
            if (call == null)
            {
                throw new ArgumentNullException(nameof(call));
            }

            if (services == null)
            {
                throw new ArgumentNullException(nameof(services));
            }

            now = WholeSeconds(now);
            StepSpec step = Contract.Step(call.Message, call.Stage, call.Mode, call.Table);
            var report = new StepReport(step == null ? null : step.Name, RequestKindOf(call), RequestIdOf(call), null);
            try
            {
                if (step == null)
                {
                    // A step nobody wrote down does nothing safe. It fails, whatever table it sits on.
                    throw new RegistrationNotInContractException();
                }

                switch (step.Name)
                {
                    case StepSpecs.Guard:
                        Guard.Check(call, services, now);
                        if (call.UserId != services.SystemUserId)
                        {
                            MarkOwnWrites(call);
                        }

                        return report;

                    case StepSpecs.Processing:
                        return Process(call, services, now, report);

                    case StepSpecs.WriteProtection:
                        Guard.CheckWrite(call, services);
                        return report;

                    case StepSpecs.DeleteProtection:
                        Guard.CheckDelete(call, services, now);
                        return report;

                    case StepSpecs.RestoreBlock:
                        Guard.CheckRestore();
                        return report;

                    case StepSpecs.Delivery:
                        return DeliveryStep.Run(call, services, now, report);

                    default:
                        return Answer(call, services, now, report);
                }
            }
            catch (TextProtocolException refused)
            {
                refused.Report = refused.Report ?? report;
                throw;
            }
            catch (RowConflictException conflict)
            {
                throw new TextProtocolException(TextErrors.ConcurrentUpdate, null, conflict) { Report = report };
            }
            catch (Exception unexpected)
            {
                throw new TextProtocolException(TextErrors.Internal, null, unexpected) { Report = report };
            }
        }

        /// <summary>
        /// Create, stage 20, inside the transaction and before the row is written. Does
        /// nothing for the plug-in's own writes and for rows that are no request.
        /// </summary>
        private static StepReport Process(StepCall call, TextServices services, DateTime now, StepReport report)
        {
            RowValues target = call.Target;
            if (call.IsOwnWrite(services.SystemUserId)
                || target == null
                || target.Number(TextColumns.Kind) != RowKinds.Request)
            {
                return report;
            }

            RequestKindSpec kind = Contract.RequestKind(target.Number(TextColumns.RequestKind));
            if (kind == null)
            {
                throw new TextProtocolException(TextErrors.ProtocolKind);
            }

            // What the guard established is not taken on trust where keys are built from it.
            if (call.UserId != call.InitiatingUserId)
            {
                throw new TextProtocolException(TextErrors.ProtocolCaller);
            }

            string malformed = Guard.FirstMalformedInput(target, kind);
            if (malformed != null)
            {
                throw new TextProtocolException(TextErrors.ProtocolFields, malformed);
            }

            // Counted a second time, now inside the transaction: here the query also sees
            // the rows the same call has already inserted.
            if (Guard.RequestLimitReached(services, call.UserId, now))
            {
                throw new TextProtocolException(TextErrors.LimitRequests);
            }

            // From here on the plug-in writes its own rows, and its steps run again for them.
            MarkOwnWrites(call);

            var request = new RequestContext(services, target, call.UserId, now, true);
            RequestOutcome outcome = kind.IsAvailable
                ? RunAtCreate(kind, request)
                : RequestOutcome.Rejected(TextErrors.NotAvailable);

            target[TextColumns.RequestStatus] = outcome.IsDone ? RequestStatuses.Done : RequestStatuses.Rejected;
            target[TextColumns.ErrorCode] = outcome.Code;
            target[TextColumns.Result] = outcome.Result;
            target[TextColumns.ExpiresOn] = now.AddMinutes(TextLimits.RequestTtlMinutes);

            // Content never stays in a request row.
            foreach (string column in TextRules.RequestContentColumns)
            {
                target[column] = null;
            }

            return new StepReport(report.Step, kind.Name, report.RequestId, outcome.Code);
        }

        /// <summary>
        /// Sets the marker of the plug-in's own writes in the step that is running. The
        /// guard sets it as well as the processing step, because the platform documents
        /// only one of the two ways it can reach the contexts below: a variable of the
        /// guard's stage is there for the stages after it. Whether a variable shows below
        /// the step that is still running, nobody says. With both, the answer does not
        /// matter.
        ///
        /// The guard does not set it for a row SYSTEM sends. Its processing step would find
        /// the marker above itself, together with SYSTEM as the user, and take the request
        /// for one of the plug-in's own writes.
        /// </summary>
        private static void MarkOwnWrites(StepCall call)
        {
            if (call.MarkOwnWrites != null)
            {
                call.MarkOwnWrites();
            }
        }

        private static RequestOutcome RunAtCreate(RequestKindSpec kind, RequestContext request)
        {
            switch (kind.Value)
            {
                case RequestKinds.SettingsRead:
                    return SettingsRead.Create();
                case RequestKinds.FieldRead:
                    return FieldRead.Create(request);
                case RequestKinds.DraftSave:
                    return DraftSave.Run(request);
                case RequestKinds.DraftCommit:
                    return DraftCommit.Run(request);
                case RequestKinds.DraftBind:
                    return DraftBind.Run(request);
                case RequestKinds.MentionRegister:
                    return MentionRegister.Run(request);
                case RequestKinds.SettingsSave:
                    return SettingsSave.Run(request);
                case RequestKinds.CleanupRun:
                    return CleanupRun.Run(request);
                case RequestKinds.SharesRevoke:
                    return SharesRevoke.Run(request);
                default:
                    return RequestOutcome.Rejected(TextErrors.NotAvailable);
            }
        }

        /// <summary>
        /// Works out the result of a reading request for one user at one moment. It does
        /// not know which step calls it: today the result step, and the processing step
        /// if a platform turned out not to deliver what is not stored.
        /// </summary>
        internal static RequestOutcome Compute(RequestKindSpec kind, RequestContext request)
        {
            switch (kind.Value)
            {
                case RequestKinds.SettingsRead:
                    return SettingsRead.Compute(request);
                case RequestKinds.FieldRead:
                    return FieldRead.Compute(request);
                default:
                    return null;
            }
        }

        /// <summary>
        /// Retrieve, stage 40: the result of a reading request, worked out at this moment
        /// and only for the user who created the row. It works on the delivered row, sets
        /// only what the retrieve asked for and writes nothing.
        /// </summary>
        private static StepReport Answer(StepCall call, TextServices services, DateTime now, StepReport report)
        {
            if (call.Delivered == null || !call.DeliveredId.HasValue || call.UserId != call.InitiatingUserId)
            {
                return report;
            }

            // The parameters come from the stored row, by a query as SYSTEM; the columns the
            // retrieve asked for need not hold them.
            var columns = new List<string>
            {
                TextColumns.Kind,
                TextColumns.RequestKind,
                TextColumns.RequestStatus,
                TextColumns.ExpiresOn,
                TextColumns.RecordTable,
                TextColumns.RecordId,
                TextColumns.SourceField,
                TextColumns.DraftId,
            };
            IReadOnlyList<TextRow> stored = services.Rows.Query(new RowQuery
            {
                Id = call.DeliveredId,
                Most = 1,
                Columns = columns,
            });
            if (stored.Count != 1)
            {
                return report;
            }

            TextRow row = stored[0];
            if (row.Values.Number(TextColumns.Kind) == RowKinds.Request)
            {
                report = new StepReport(report.Step, null, call.DeliveredId, null);
            }

            RequestKindSpec kind = Contract.RequestKind(row.Values.Number(TextColumns.RequestKind));
            bool answers = row.Values.Number(TextColumns.Kind) == RowKinds.Request
                && row.Values.Number(TextColumns.RequestStatus) == RequestStatuses.Done
                && kind != null
                && kind.IsComputed
                && kind.IsAvailable
                && row.CreatedBy == call.UserId
                && row.Values.Time(TextColumns.ExpiresOn).HasValue
                && !row.IsExpired(now);
            if (!answers || Guard.FirstMalformedInput(row.Values, kind) != null)
            {
                return report;
            }

            RequestOutcome outcome = Compute(kind, new RequestContext(services, row.Values, call.UserId, now, false));
            if (outcome == null)
            {
                return report;
            }

            if (outcome.IsDone)
            {
                Deliver(call, TextColumns.Result, outcome.Result);
                foreach (string column in kind.OutputColumns)
                {
                    object value;
                    Deliver(call, column, outcome.Output.TryGetValue(column, out value) ? value : null);
                }
            }
            else
            {
                // The answer says rejected; the stored row stays as it is.
                Deliver(call, TextColumns.RequestStatus, RequestStatuses.Rejected);
                Deliver(call, TextColumns.ErrorCode, outcome.Code);
                Deliver(call, TextColumns.Result, null);
                foreach (string column in kind.OutputColumns)
                {
                    Deliver(call, column, null);
                }
            }

            return new StepReport(report.Step, kind.Name, call.DeliveredId, outcome.Code);
        }

        /// <summary>Sets a column of the answer if the retrieve asked for it. No selection asks for all.</summary>
        private static void Deliver(StepCall call, string column, object value)
        {
            bool asked = call.RequestedColumns == null;
            if (!asked)
            {
                foreach (string requested in call.RequestedColumns)
                {
                    asked |= string.Equals(requested, column, StringComparison.Ordinal);
                }
            }

            if (asked)
            {
                call.Delivered[column] = value;
            }
        }

        /// <summary>
        /// The time as the table keeps it and as the results write it: UTC, without
        /// fractions of a second. What a request writes and what it answers are then
        /// the same value.
        /// </summary>
        private static DateTime WholeSeconds(DateTime time)
        {
            DateTime utc = time.Kind == DateTimeKind.Local ? time.ToUniversalTime() : time;
            return new DateTime(utc.Ticks - (utc.Ticks % TimeSpan.TicksPerSecond), DateTimeKind.Utc);
        }

        /// <summary>The request kind a trace line may name, known before anything is checked.</summary>
        private static string RequestKindOf(StepCall call)
        {
            RowValues target = call.Target;
            if (target == null || target.Number(TextColumns.Kind) != RowKinds.Request)
            {
                return null;
            }

            RequestKindSpec kind = Contract.RequestKind(target.Number(TextColumns.RequestKind));
            return kind == null ? null : kind.Name;
        }

        /// <summary>
        /// The id a trace line may name: that of a request row a client sends. The id of any
        /// other row is not on the list of what the trace holds (contract §6.12).
        /// </summary>
        private static Guid? RequestIdOf(StepCall call)
        {
            RowValues target = call.Target;
            if (target == null || target.Number(TextColumns.Kind) != RowKinds.Request)
            {
                return null;
            }

            object id = target[TextColumns.TextId];
            return id is Guid ? (Guid?)(Guid)id : null;
        }
    }
}
