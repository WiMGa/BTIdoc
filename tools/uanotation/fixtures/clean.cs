using System;
// var iSkip = 1; — комментарий не код
/* var iSkip2 = DateTime.Now; */
public class CClean
{
    private readonly string _sName = "var x = DateTime.Now";
    public string fnRun(int iCount, string sPrefix = "var")
    {
        string sVerbatim = @"var ""y"" = 2";
        string sInterp = $"{(iCount > 0 ? "var z" : "DateTime.Now")} var";
        string sRaw = """
            var raw = DateTime.Now;
            """;
        char sQuote = '"';
        DateTime tmNow = DateTime.UtcNow;
        foreach (string sItem in new[] { "a" }) { }
        for (int i = 0; i < iCount; i++) { }
        Func<int, int> fnDouble = (iX) => iX * 2;
        return sVerbatim + sInterp + sRaw + sQuote + tmNow + _sName + sPrefix;
    }
}
