#include "runtime_nes.h"

static uint8_t padState = 0U;

void readInput(void) {
    padState = readJoy1();
    if (padState & PAD_A) {
        padState = PAD_START;
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
