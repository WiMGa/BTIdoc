public class Builder
{
    public int Build(string symbol, int range)
    {
        int count = 0;
        foreach (string item in new string[0]) count += item.Length;
        return count + range;
    }
}
