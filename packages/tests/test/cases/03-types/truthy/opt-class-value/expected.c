#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;
typedef struct { bool has_value; Point value; } opt_Point;

int main(void) {
    TSC_INIT();
    opt_Point p = {true, {0}};
    if (p.has_value) {
        tsc_out_str("yes\n");
    } else {
        tsc_out_str("no\n");
    }
    return 0;
}
