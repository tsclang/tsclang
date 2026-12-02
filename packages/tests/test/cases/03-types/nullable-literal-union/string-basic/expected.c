#include "runtime.h"

typedef enum { Maybe_yes, Maybe_no } Maybe;
static const char *Maybe_values[] = { "yes", "no" };
typedef struct { bool has_value; Maybe value; } opt_Maybe;

int main(void) {
    TSC_INIT();
    const opt_Maybe m = {true, Maybe_yes};
    const opt_Maybe n = {false, 0};
    if (m.has_value) {
        tsc_out_bool(m.value == Maybe_yes);
        tsc_out_ch('\n');
    }
    return 0;
}
