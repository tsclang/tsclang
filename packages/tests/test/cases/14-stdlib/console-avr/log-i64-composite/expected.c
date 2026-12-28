#include "runtime.h"

typedef struct { int64_t a; uint64_t b; } Big;

int main(void) {
    TSC_INIT();
    Big b = { .a = 9007199254740993LL, .b = 18446744073709551615ULL };
    tsc_out_str("Big { ");
    tsc_out_str("a: ");
    tsc_out_i64(b.a);
    tsc_out_str(", b: ");
    tsc_out_u64(b.b);
    tsc_out_str(" }");
    tsc_out_ch('\n');
    return 0;
}
