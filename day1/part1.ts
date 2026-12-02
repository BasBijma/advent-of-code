import { getInputFile } from '../globals'; // automates getting input.txt for corresponding day for every day 
const input = getInputFile(import.meta.url).split('\n');
type IdCount = { value: number; count: number };
const list: IdCount[] = [];
let result = 0;

for (let i = 0; i < input.length; i++) {
    const existing = list.find(item => item.value === input[i]);
    if (!existing) {
        list.push({ value: input[i], count: 1 });
    } else {
        existing.count++;
    }
}
console.log(list)

list.sort((a, b) => a.count - b.count);
result = list[0].value * list[1].value * list[2].value;

console.log(result)