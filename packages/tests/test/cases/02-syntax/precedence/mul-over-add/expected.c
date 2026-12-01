#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_bool(2 + 3 * 4 == 14);
    tsc_out_ch('\n');
    return 0;
}
