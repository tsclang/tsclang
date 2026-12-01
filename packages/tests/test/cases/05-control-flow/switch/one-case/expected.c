#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t x = 1;
    switch (x) {
        case 1:
            tsc_out_str("one\n");
            break;
        default:
            tsc_out_str("other\n");
    }
    return 0;
}
