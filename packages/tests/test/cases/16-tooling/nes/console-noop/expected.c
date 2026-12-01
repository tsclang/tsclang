#include "runtime_nes.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("boot\n");
    return 0;
}
