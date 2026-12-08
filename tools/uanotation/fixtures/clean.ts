interface IItem { sName: string }
const lItems: IItem[] = [];
let iTotal: number = 0;
export function fnSum(lInput: IItem[], dScale: number = 1): number {
  for (const eItem of lInput) iTotal += eItem.sName.length * dScale;
  return iTotal + lItems.length;
}
