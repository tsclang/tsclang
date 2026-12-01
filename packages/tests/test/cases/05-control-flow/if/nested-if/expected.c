#include "runtime.h"

int main(void) {
    TSC_INIT();
    if (true) {
        if (false) {
            tsc_out_str("inner-then\n");
        } else {
            tsc_out_str("inner-else\n");
        }
    }
    return 0;
}
