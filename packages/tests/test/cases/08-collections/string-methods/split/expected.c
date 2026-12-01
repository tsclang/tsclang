#include "runtime.h"

int main(void) {
    TSC_INIT();
    const String s = STR_LIT("a,b,c");
    String *parts = NULL;
    int32_t parts_len = 0;
    tsc_string_split(s, STR_LIT(","), &parts, &parts_len);
    tsc_out_string(parts[0]);
    tsc_out_ch('\n');
    tsc_out_string(parts[1]);
    tsc_out_ch('\n');
    tsc_out_string(parts[2]);
    tsc_out_ch('\n');
    tsc_string_array_free(parts, parts_len);
    tsc_string_release(s);
    return 0;
}
