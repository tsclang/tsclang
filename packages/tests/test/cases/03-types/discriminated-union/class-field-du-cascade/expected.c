#include "runtime.h"

typedef struct { String name; } Inner;
typedef enum { Ev_err, Ev_ok } Ev_tag;
static const char *Ev_tag_values[] = { "err", "ok" };
typedef struct { Ev_tag kind; union { Inner inner; int32_t code; }; } Ev;
typedef struct { Ev ev; } Holder;

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Ev_free(Ev *self) {
    if (!self) return;
    switch (self->kind) {
        case Ev_err: Inner_free(&self->inner); break;
        default: break;
    }
}

static void Holder_free(Holder *self) {
    if (!self) return;
    Ev_free(&self->ev);
}

void _tsc_main(void) {
    Holder h = {0};
    h.ev = (Ev){ .kind = Ev_err, .inner = { .name = STR_LIT("boom") } };
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_strings());
    if (h.ev.kind == Ev_err) {
        tsc_out_string(h.ev.inner.name);
        tsc_out_ch('\n');
    }
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_strings());
    Holder_free(&h);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
