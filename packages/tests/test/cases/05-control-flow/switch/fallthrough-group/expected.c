#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 1;
    switch (x) {
        case 1:
        case 2:
            tsc_out_str("one-or-two\n");
            break;
        default:
            tsc_out_str("other\n");
    }
    return 0;
}
