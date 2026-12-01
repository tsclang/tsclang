#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("first\n");
    tsc_out_str("second\n");
    tsc_out_str("third\n");
    return 0;
}
