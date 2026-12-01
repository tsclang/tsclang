#include "runtime.h"

int main(void) {
    TSC_INIT();
    if (false) {
        tsc_out_str("yes\n");
    } else {
        tsc_out_str("no\n");
    }
    return 0;
}
