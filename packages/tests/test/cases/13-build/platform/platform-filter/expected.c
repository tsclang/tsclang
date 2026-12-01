#include "runtime.h"

void avrOnly(void) {
    tsc_out_str("avr\n");
}

int main(void) {
    TSC_INIT();
    avrOnly();
    return 0;
}
