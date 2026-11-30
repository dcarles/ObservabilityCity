using YamlDotNet.Core;
using YamlDotNet.Core.Events;
using YamlDotNet.Serialization;

namespace ObservabilityCity.Core.Registry;

/// <summary>
/// Reads <c>resources:</c> in a defaults block or a system: a mapping with <c>amber</c> and <c>red</c> like every other threshold, or the word <c>off</c>. Any other word is an error,
/// and so is a key that is not amber or red, as everywhere else in the files.
/// </summary>
internal sealed class ResourceThresholdsConverter : IYamlTypeConverter
{
    public bool Accepts(Type type) => type == typeof(ResourceThresholdsFile);

    public object? ReadYaml(IParser parser, Type type, ObjectDeserializer rootDeserializer)
    {
        if (parser.TryConsume<Scalar>(out var word))
        {
            if (word.Value.Equals("off", StringComparison.OrdinalIgnoreCase)) return new ResourceThresholdsFile { Off = true };
            throw new YamlException(word.Start, word.End, $"resources must be {{ amber, red }} or the word off, not '{word.Value}'");
        }
        var file = new ResourceThresholdsFile();
        parser.Consume<MappingStart>();
        while (!parser.TryConsume<MappingEnd>(out _))
        {
            var key = parser.Consume<Scalar>();
            var value = parser.Consume<Scalar>();
            switch (key.Value)
            {
                case "amber": file.Amber = ParseShare(key, value); break;
                case "red": file.Red = ParseShare(key, value); break;
                default: throw new YamlException(key.Start, key.End, $"Property '{key.Value}' not found on type 'ResourceThresholdsFile'.");
            }
        }
        return file;
    }

    private static double ParseShare(Scalar key, Scalar value) =>
        double.TryParse(value.Value, System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out var d)
            ? d
            : throw new YamlException(value.Start, value.End, $"{key.Value} must be a number, not '{value.Value}'");

    public void WriteYaml(IEmitter emitter, object? value, Type type, ObjectSerializer serializer) => throw new NotSupportedException();
}
