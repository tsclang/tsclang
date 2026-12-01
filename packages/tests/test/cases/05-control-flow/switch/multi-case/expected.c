#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 2;
    switch (x) {
        case 1:
            tsc_out_str("one\n");
            break;
        case 2:
            tsc_out_str("two\n");
            break;
        case 3:
            tsc_out_str("three\n");
            break;
        default:
            tsc_out_str("other\n");
    }
    return 0;
}
