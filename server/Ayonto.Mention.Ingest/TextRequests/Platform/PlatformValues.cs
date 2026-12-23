using System;
using Microsoft.Xrm.Sdk;

namespace Ayonto.Mention.Ingest.TextRequests.Platform
{
    /// <summary>
    /// Carries attribute values between the SDK's types and the ones the request logic
    /// knows. Nothing is decided here; a value the logic has no use for becomes a
    /// <see cref="ForeignValue"/>, so that the guard still sees that there is one.
    /// </summary>
    internal static class PlatformValues
    {
        public static RowValues FromEntity(Entity entity)
        {
            var values = new RowValues();
            if (entity == null)
            {
                return values;
            }

            foreach (var attribute in entity.Attributes)
            {
                values[attribute.Key] = FromPlatform(attribute.Value);
            }

            return values;
        }

        /// <summary>
        /// The attributes of a write, with the id of the row among them. The id can come
        /// as an attribute or as the id of the entity; two that differ are no id.
        /// </summary>
        public static RowValues FromTarget(Entity target)
        {
            RowValues values = FromEntity(target);
            if (target == null || target.Id == Guid.Empty)
            {
                return values;
            }

            object named = values[TextColumns.PrimaryId];
            if (named == null)
            {
                values[TextColumns.PrimaryId] = target.Id;
            }
            else if (!(named is Guid) || (Guid)named != target.Id)
            {
                values[TextColumns.PrimaryId] = ForeignValue.Instance;
            }

            return values;
        }

        public static object FromPlatform(object value)
        {
            if (value == null || value is string || value is int || value is bool || value is Guid)
            {
                return value;
            }

            if (value is DateTime)
            {
                return ((DateTime)value).ToUniversalTime();
            }

            var choice = value as OptionSetValue;
            if (choice != null)
            {
                return choice.Value;
            }

            var reference = value as EntityReference;
            if (reference != null)
            {
                return new RowRef(reference.LogicalName, reference.Id);
            }

            return ForeignValue.Instance;
        }

        /// <summary>The value as the platform wants it for a column of the tool table.</summary>
        public static object ToPlatform(string column, object value)
        {
            if (value is int)
            {
                ColumnSpec spec = Contract.Column(column);
                return spec != null && spec.Type == ColumnType.Choice ? new OptionSetValue((int)value) : value;
            }

            var reference = value as RowRef;
            return reference != null ? new EntityReference(reference.Table, reference.Id) : value;
        }

        public static Entity ToEntity(RowValues values)
        {
            var entity = new Entity(TextColumns.Table);
            foreach (string name in values.Names)
            {
                entity[name] = ToPlatform(name, values[name]);
            }

            return entity;
        }

        /// <summary>
        /// Carries back what a step changed: every attribute whose value is another one
        /// than before. What the step left alone is not touched.
        /// </summary>
        public static void CopyChanges(RowValues before, RowValues after, Entity entity)
        {
            foreach (string name in after.Names)
            {
                object value = after[name];
                if (value is ForeignValue || (before.Contains(name) && Equals(before[name], value)))
                {
                    continue;
                }

                entity[name] = ToPlatform(name, value);
            }
        }
    }
}
