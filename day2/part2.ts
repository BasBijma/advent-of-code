import { getInputFile } from '../globals'; // automates getting input.txt for corresponding day for every day 
const input = getInputFile(import.meta.url).split('');
const colorList = ['r', 'o', 'y', 'g', 'b', 'v'];
let prevColorIndex = 0; // the robot starts on red
let result = 0;

input: for (let i = 0; i < input.length; i++) {
    for (let j = 0; j < colorList.length; j++) {
        if (input[i] === colorList[j]) {
            let distance = j - prevColorIndex;
            if (distance <= 0) {
                distance += colorList.length;
            }
            console.log(i, '=', input[i], 'adding:', distance);
            result += distance;
            prevColorIndex = j;
            continue input;
        }
    }
}

console.log(input.length * colorList.length - 5) // 5 is amount of colors in input