using System;
public class CBadTime
{
    public DateTime fnStamp() => DateTime.Now;
    public DateTime fnDay() => DateTime.Today;
    public DateTimeOffset fnOffset() => DateTimeOffset.Now;
}
